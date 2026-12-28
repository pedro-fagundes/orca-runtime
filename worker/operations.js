import { randomUUID } from 'node:crypto';
import { apply, exportPlan, exportProject, preview, projectConfig, record, register, restoreLocal, restoreProject, } from "./config.js";
import { control, view } from "./client.js";
import { detect } from "./discovery.js";
import { branches, worktree } from "./worktrees.js";
import { validate, fields, idPattern } from "./schema.js";
import { checkout } from "./tools.js";
import { requireRoot, DocaError, hostId } from "./storage.js";
import { operationPattern } from "./model.js";
export const operations = [
    'detect',
    'register',
    'config',
    'diff',
    'validate',
    'apply',
    'import',
    'export',
    'rollback',
    'branches',
    'worktree',
    'list',
    'start',
    'plan',
    'get',
    'stop',
    'logs',
    'restart',
    'recover',
    'status',
];
export async function operate(path, origin, op, opt = {}, input) {
    if (!operations.includes(op) ||
        !fields(opt, 'recipe owner request port runId expected confirm previous source branch projectFile'))
        throw new DocaError('invalid_params', 'Use uma operação conhecida, sem comandos de shell.');
    const root = await requireRoot(path);
    const owner = origin === 'panel' ? 'local' : (opt.owner ?? 'agent');
    if (typeof owner !== 'string' || !idPattern.test(owner))
        throw new DocaError('invalid_params', 'Identificação de agente inválida.');
    const request = opt.request ?? randomUUID();
    if (typeof request !== 'string' || !operationPattern.test(request))
        throw new DocaError('invalid_params', 'ID de operação inválido.');
    if (op === 'detect')
        return detect(root);
    if (op === 'register')
        return register(await detect(root));
    if (op === 'config')
        return record(root);
    if (op === 'validate')
        return { valid: true, config: validate(input) };
    if (op === 'apply' || op === 'diff' || op === 'import') {
        const value = op === 'import' ? (await projectConfig(root)).value : (input ?? (await detect(root)).proposal);
        if (!value)
            throw new DocaError('missing', 'Arquivo .orca/runtime.json ausente.');
        if (op === 'diff' || !opt.confirm)
            return preview(root, value);
        return apply(root, value, opt.expected ?? '', opt.confirm);
    }
    if (op === 'export') {
        if (!opt.projectFile || !opt.confirm)
            return exportPlan(root);
        if (origin !== 'agent')
            throw new DocaError('not_permitted', 'Exportação disponível apenas na CLI local.');
        return exportProject(root, opt.expected ?? '', opt.confirm);
    }
    if (op === 'rollback') {
        if (!opt.previous || !opt.expected || opt.confirm !== opt.expected)
            throw new DocaError('confirm', 'Confirme a revisão atual e a revisão a restaurar.');
        if (opt.projectFile && origin !== 'agent')
            throw new DocaError('not_permitted', 'Reversão de arquivo disponível apenas na CLI local.');
        return opt.projectFile
            ? restoreProject(root, opt.expected, opt.previous)
            : restoreLocal(root, opt.expected, opt.previous);
    }
    if (op === 'branches')
        return branches(root);
    if (op === 'worktree') {
        const result = await worktree(root, opt.source ?? '', opt.branch ?? '', opt.confirm);
        if (result.created)
            await register(await detect(result.path));
        return result;
    }
    const req = {
        root,
        origin,
        owner,
        request,
        op,
        recipe: opt.recipe,
        port: opt.port,
        runId: opt.runId,
        confirm: opt.confirm,
    };
    if (op === 'start' || op === 'restart') {
        if (!opt.confirm)
            req.op = 'plan';
        else if (!opt.request)
            throw new DocaError('invalid_params', 'Repita o ID da prévia em --request.');
    }
    if (['list', 'status', 'get', 'logs'].includes(op)) {
        const { unlocked: _unlocked, ...snapshot } = await view();
        const runs = snapshot.runs.filter((r) => r.root === root);
        if (op === 'list' || op === 'status')
            return {
                view: {
                    ...snapshot,
                    recovery: snapshot.recovery?.filter((v) => v.root === root),
                    runs,
                    resources: snapshot.resources.filter((r) => runs.some((v) => v.resourceIds.includes(r.id))),
                },
            };
        if (!snapshot.online) {
            const run = runs.find((r) => r.id === opt.runId);
            if (!run)
                throw new DocaError('not_found', 'Execução não encontrada.');
            if (op === 'logs')
                throw new DocaError('offline', 'Os logs em memória do supervisor não estão disponíveis.');
            return { run };
        }
    }
    return control(req);
}
export async function identity(root) {
    return { contract: 1, host: hostId(), root, worktree: (await checkout(root)) ?? null };
}

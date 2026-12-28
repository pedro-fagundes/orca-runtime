import { basename } from 'node:path';
import { checkout, parallel } from "./tools.js";
import { collect, associate } from "./inventory.js";
import { readJSON, save, statePath, keyFor, publicError, fail, DocaError } from "./storage.js";
import { operationPattern } from "./model.js";
import { sameIdentity, ps } from "./processes.js";
import { view } from "./client.js";
import { operate } from "./operations.js";
import { fields } from "./schema.js";
import { live } from "./control.js";
import { record, records, register, projectFileAvailable } from "./config.js";
import { discover } from "./discovery.js";
const linkPath = () => statePath('links.json');
export async function interactive(source, signal) {
    const data = await collect(source, signal);
    try {
        const state = await view();
        data.managed = state;
        const links = (await readJSON(linkPath())) ?? [];
        for (const g of data.groups) {
            const leader = g.processes[0];
            if (state.online && state.supervisor === leader.pid) {
                g.category = 'tool';
                g.name = 'Doca • supervisor';
            }
            const run = state.online &&
                state.runs.find((r) => live(r.status) && r.identity && sameIdentity(r.identity, leader));
            if (run) {
                g.managedId = run.id;
                g.name = run.recipe;
                g.origin = (run.origin === 'agent' ? 'Agente • ' + run.owner : 'Painel') + ' · ' + run.id;
                const app = g.processes.find((p) => p.pid === run.listener) ?? g.processes.find((p) => p.pid !== leader.pid);
                if (app)
                    g.kind = app.kind;
                continue;
            }
            const link = links.find((l) => sameIdentity(l.identity, leader));
            const ws = link && data.workspaces.find((w) => w.id === link.workspaceId && w.local && w.exists && !w.home);
            if (ws) {
                g.linked = true;
                g.workspaceId = ws.id;
                g.projectId = ws.projectId ?? undefined;
                g.certainty = 'confirmada';
                g.reason = 'Associação visual manual. Não concede controle sobre a execução.';
            }
        }
        if (state.issue)
            data.warnings.push({
                source: 'Supervisor',
                reason: state.issue,
                action: 'Confira as execuções gerenciadas.',
            });
    }
    catch {
        data.warnings.push({
            source: 'Doca',
            reason: 'Estado local indisponível.',
            action: 'Verifique a pasta privada e as permissões.',
        });
    }
    return data;
}
async function link(data, req) {
    const g = data.groups.find((r) => r.id === req.target);
    if (!g || g.managedId || g.category !== 'runtime')
        throw new DocaError('invalid_params', 'Selecione um processo externo atual.');
    const p = g.processes[0];
    const { pid, started, group, ppid } = p;
    if (!sameIdentity(p, (await ps()).get(pid)))
        throw new DocaError('identity', 'Processo alterado. Atualize o inventário.');
    const list = ((await readJSON(linkPath())) ?? []).filter((l) => l.identity.pid !== pid && data.groups.some((v) => sameIdentity(l.identity, v.processes[0])));
    if (req.action === 'link') {
        const w = data.workspaces.find((w) => w.id === req.workspaceId && w.local && w.exists && !w.home);
        if (!w)
            throw new DocaError('invalid_root', 'Selecione um workspace local.');
        list.push({ identity: { pid, ppid, group, started }, workspaceId: w.id });
    }
    await save(linkPath(), list);
    return { linked: req.action === 'link' };
}
async function catalog(data, signal) {
    const items = new Map();
    for (const w of data.workspaces) {
        if (!w.local || !w.exists || w.home)
            continue;
        const key = keyFor(w.path);
        items.set(key, {
            root: w.path,
            name: w.project || w.name,
            branch: w.git?.branch ?? w.branch ?? undefined,
            gitRoot: w.git?.root === w.path,
            key,
            workspaceId: w.id,
            projectId: w.projectId ?? undefined,
            mode: 'new',
            count: 0,
        });
    }
    // Refresh branches when listing the catalog, never during an unrelated control action.
    await parallel(await records(), 4, async (rec) => {
        signal?.throwIfAborted();
        const key = keyFor(rec.root), w = items.get(key);
        const git = signal ? await checkout(rec.root, signal) : rec.detection?.git;
        const match = associate(rec.root, git, data.workspaces);
        items.set(key, {
            key,
            root: rec.root,
            name: w?.name ?? basename(rec.root),
            branch: git?.branch ?? (signal ? undefined : w?.branch),
            mode: rec.mode,
            gitRoot: git?.root === rec.root,
            count: rec.config.recipes.length,
            workspaceId: w?.workspaceId ?? match.workspaceId,
            projectId: w?.projectId ?? match.projectId,
        });
    });
    signal?.throwIfAborted();
    return [...items.values()].sort((a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
}
export async function panelOperation(inventory, raw, signal) {
    const req = raw;
    if (!fields(raw, 'id action key options input target workspaceId') ||
        typeof req.id !== 'string' ||
        !operationPattern.test(req.id))
        throw Object.assign(new Error('Operação inválida.'), { code: 'invalid_params' });
    try {
        const data = await inventory.get(false, signal);
        signal.throwIfAborted();
        const apply = async () => {
            if (req.action === 'link' || req.action === 'unlink')
                return link(data, req);
            if (req.action === 'sync') {
                const found = await discover(data.workspaces.filter((w) => w.local && !w.home && w.exists).map((w) => w.path));
                let updated = 0;
                for (const item of found.records) {
                    signal.throwIfAborted();
                    const saved = await register(item);
                    if (saved.result === 'cadastrado')
                        updated++;
                }
                return { updated, total: found.records.length, skipped: found.skipped.length };
            }
            const options = await catalog(data, req.action === 'catalog' ? signal : undefined);
            if (req.action === 'catalog')
                return options;
            const project = options.find((v) => v.key === req.key);
            if (!project)
                throw new DocaError('invalid_root', 'Selecione um checkout conhecido pelo Doca.');
            const opts = req.options ?? {};
            if (['export', 'rollback'].includes(req.action))
                fail('not_permitted', 'Use a CLI local para escrever ou reverter arquivos.');
            if (req.action === 'config') {
                const rec = await record(project.root);
                const canImport = await projectFileAvailable(project.root);
                if (!rec.value) {
                    const result = (await operate(project.root, 'panel', 'detect'));
                    return {
                        canImport,
                        revision: rec.revision,
                        value: { mode: 'new', config: result.proposal, detection: result },
                    };
                }
                return { ...rec, canImport };
            }
            signal.throwIfAborted();
            return operate(project.root, 'panel', req.action, opts, req.input);
        };
        const result = await apply();
        if (['start', 'stop', 'restart', 'link', 'unlink', 'worktree', 'recover'].includes(req.action))
            inventory.invalidate();
        return { id: req.id, ok: true, result };
    }
    catch (e) {
        return { id: req.id, ok: false, error: publicError(e) };
    }
}

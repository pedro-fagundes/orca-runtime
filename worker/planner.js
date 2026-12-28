import { join, dirname } from 'node:path';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { checkout, command, program } from "./tools.js";
import { trusted, inspectRecipe } from "./config.js";
import { order } from "./schema.js";
import { meets } from "./dependencies.js";
import { pythonCheck } from "./python.js";
import { DocaError, exists, textFile } from "./storage.js";
import { proposePort, listeners } from "./network.js";
import { canControl } from "./control.js";
async function installed(root, dir) {
    const pkg = JSON.parse((await textFile(join(dir, 'package.json'))) ?? '{}');
    const required = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})].filter((k) => !(k in (pkg.optionalDependencies ?? {})));
    if (!required.length || (await exists(join(root, '.pnp.cjs'))))
        return;
    const paths = [];
    for (let p = dir;; p = dirname(p)) {
        paths.push(p);
        if (p === root || p === dirname(p))
            break;
    }
    let missing = 0;
    for (const name of required) {
        if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_-][a-z0-9_.-]*$/i.test(name))
            throw new DocaError('invalid_file', 'Dependência incompatível com o cadastro.');
        let seen = false;
        for (const p of paths)
            if (await exists(join(p, 'node_modules', name, 'package.json'))) {
                seen = true;
                break;
            }
        if (!seen)
            missing++;
    }
    if (missing)
        throw new DocaError('dependencies_missing', missing + ' dependências não encontradas no checkout.', 'Use o gerenciador do projeto para prepará-las antes de iniciar.');
}
export async function executable(r, dir, root) {
    const venv = join(dir, '.venv', 'bin', 'python');
    const file = r.runtime === 'python' && (await exists(venv))
        ? venv
        : await program(r.runtime === 'python' ? 'python3' : 'node');
    if (!file)
        throw new DocaError('runtime_missing', 'Runtime ' + r.runtime + ' não localizado.', 'Instale a versão exigida ou prepare o ambiente virtual deste checkout.');
    try {
        await access(file, constants.X_OK);
    }
    catch {
        throw new DocaError('runtime_missing', 'O runtime local não pode ser executado.');
    }
    const raw = await command(file, ['--version']);
    const version = raw.match(/\d+\.\d+\.\d+/)?.[0];
    if (!version || (r.version && !meets(version, r.version)))
        throw new DocaError('runtime_version', 'Versão de ' + r.runtime + ' incompatível com ' + (r.version ?? 'a receita') + '.');
    if (r.entry.kind === 'package') {
        await installed(root, dir);
        const manager = await program(r.entry.manager);
        if (!manager)
            throw new DocaError('missing_manager', 'Gerenciador ' + r.entry.manager + ' indisponível.');
        return { runtime: manager, version };
    }
    const python = r.runtime === 'python' ? await pythonCheck(file, file === venv, dir, r.entry) : undefined;
    return { runtime: file, version, python };
}
export function invocation(step) {
    const r = step.recipe, e = r.entry;
    const args = e.kind === 'package'
        ? ['run', e.script]
        : e.kind === 'module'
            ? ['-m', e.name, ...(e.target ? [e.target] : [])]
            : [e.path];
    const env = {
        AWS_CONFIG_FILE: '/dev/null',
        AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
        AWS_EC2_METADATA_DISABLED: 'true',
        npm_config_update_notifier: 'false',
        COREPACK_ENABLE_NETWORK: '0',
    };
    if (step.port && r.port?.mode === 'env')
        env[r.port.key] = String(step.port);
    if (step.port && r.port?.mode === 'arg') {
        if (e.kind === 'package' && e.manager === 'npm')
            args.push('--');
        args.push('--port', String(step.port));
    }
    if (step.database) {
        const db = step.database;
        env.DB_HOST = '127.0.0.1';
        env.DB_PORT = String(db.port);
        if (db.protocol === 'postgres') {
            env.PGHOST = env.DB_HOST;
            env.PGPORT = env.DB_PORT;
        }
    }
    env.DOCA_ENVIRONMENT = r.environment;
    return { file: step.runtime, args, env, cwd: step.dir };
}
export const noAccess = async (r, db) => {
    if (r.aws || db)
        throw new DocaError('access_required', 'Um perfil protegido precisa ser validado antes de iniciar.');
    return [];
};
export async function plan(req, current, check = noAccess) {
    const rec = await trusted(req.root);
    const config = rec.config;
    const recipe = req.recipe;
    const steps = [];
    const reserved = new Set();
    const table = await listeners();
    const git = await checkout(req.root);
    const restarting = current.find((r) => r.id === req.runId);
    if (req.runId &&
        (!restarting || restarting.recipe !== recipe || !canControl(restarting, req.root, req.origin, req.owner)))
        throw new DocaError('not_owned', 'A execução indicada não pertence ao solicitante.');
    if (restarting?.identity && restarting.port && restarting.status === 'ready') {
        for (const pid of restarting.processes)
            if (table.get(pid)?.group === restarting.identity.group)
                table.delete(pid);
    }
    for (const r of order(config, recipe)) {
        const { dir } = await inspectRecipe(req.root, r);
        const runtime = await executable(r, dir, req.root);
        const database = config.databases.find((v) => v.id === r.database);
        const profiles = await check(r, database?.access, req.root, rec.fingerprint);
        const resources = config.resources.filter((v) => r.compose.includes(v.id) || database?.compose === v.id);
        const reuse = r.id !== recipe
            ? current.find((x) => x.root === req.root &&
                x.recipe === r.id &&
                x.status === 'ready' &&
                x.fingerprint === rec.fingerprint &&
                JSON.stringify(x.profiles) === JSON.stringify(profiles) &&
                x.dependencies.length === r.needs.length &&
                // A dependency may have been renewed two or more levels down the graph.
                r.needs.every((key, i) => {
                    const selected = steps.find((s) => s.recipe.id === key)?.reuse;
                    return !!selected && x.dependencies[i] === selected;
                }))
            : undefined;
        const port = reuse
            ? { port: reuse.port }
            : r.port
                ? r.id === recipe &&
                    restarting?.status === 'ready' &&
                    restarting.port &&
                    restarting.port === (req.port ?? r.port.value)
                    ? { port: restarting.port, requested: restarting.port }
                    : await proposePort(r.port, r.id === recipe ? req.port : undefined, reserved, table)
                : {};
        if (r.id === recipe && req.port && !r.port)
            throw new DocaError('fixed_port', 'Esta receita não declara uma porta configurável.');
        if (port.port)
            reserved.add(port.port);
        steps.push({ recipe: r, dir, ...runtime, ...port, resources, database, profiles, reuse: reuse?.id });
    }
    for (const step of steps)
        if (step.resources.some((r) => reserved.has(r.published)) ||
            (step.database && reserved.has(step.database.port)))
            throw new DocaError('port_busy', 'O plano usa a mesma porta para aplicação e dependência.');
    return {
        restartId: req.runId,
        root: req.root,
        git,
        origin: req.origin,
        owner: req.owner,
        recipe,
        request: req.request,
        fingerprint: rec.fingerprint,
        confirm: randomUUID(),
        expires: Date.now() + 120000,
        steps,
    };
}

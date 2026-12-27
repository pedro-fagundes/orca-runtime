import { readdir, realpath } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { parseCompose, pyproject } from "./dependencies.js";
import { command, checkout, home, physical, program } from "./tools.js";
import { requireRoot, textFile, exists, DocaError } from "./storage.js";
import { managers, idPattern, emptyConfig, safeRelative, validPort, validate, } from "./schema.js";
const dict = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const declarationName = (name) => /^[a-z0-9][a-z0-9:._-]{0,86}$/i.test(name);
const omit = /^(?:\.|__|node_modules$|vendor$|venv$|env$|out$|outputs?$|reports?$|exports?$|screenshots?$|renders?$|rasters?.*$|downloads?$|handoffs?$|history$|test[s]?$|testdata$|logs?$|dist$|build$|target$|tmp$|temp$|cache$|coverage$|generated$|bin$|lib64$|pods$|artifacts$|android$|ios$|deriveddata$|public$|static$|log[s]?$|storage$|volume[s]?$|data$|assets$|dumps?$|docs$|archives?$|examples?$|fixtures?$|snapshots?$|secrets?$|credentials?$|keys?$|backups?$|certs?$|\.?terraform$|.*(?:password|private.key|credential|token|secret|keychain|backup|\.cache).*)/i;
const composeName = /^(?:docker-)?compose(?:[.-][a-z0-9-]+)*\.ya?ml$/i;
const numericVersion = (v) => typeof v === 'string' && v.length <= 90 && /^[v0-9a-z.*~^<>= |,-]+$/i.test(v) && /\d/.test(v)
    ? v.trim()
    : undefined;
const asId = (s) => s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 80);
const locks = {
    'pnpm-lock.yaml': 'pnpm',
    'yarn.lock': 'yarn',
    'package-lock.json': 'npm',
    'npm-shrinkwrap.json': 'npm',
    'bun.lockb': 'bun',
    'bun.lock': 'bun',
};
const selectedManager = (pkg, files, inherited) => {
    const declared = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
    const options = new Set();
    for (const [name, m] of Object.entries(locks))
        if (files.has(name))
            options.add(m);
    if (declared && managers.includes(declared))
        options.add(declared);
    return options.size > 1 ? undefined : (options.values().next().value ?? inherited ?? 'npm');
};
const portHints = (s) => [
    ...new Set([...s.matchAll(/(?:^|\s)(?:--port[= ]|-p |PORT=)([0-9]{4,5})(?=\s|$)/g)]
        .map((m) => +m[1])
        .filter(validPort)),
];
const refs = (s) => [
    ...new Set(s.match(/\b(?:AWS_PROFILE|AWS_REGION|DATABASE_URL|DB_HOST|DB_PORT|PGHOST|PGPORT|NODE_ENV|PORT)\b/g) ?? []),
];
const simple = (s) => /^(?:vite(?: dev)?|next dev|nuxt dev|astro dev|nest start --watch|react-scripts start|node (?:--watch )?[\w./-]+\.[cm]?js|tsx (?:watch )?[\w./-]+\.ts)(?: --port(?: |\=)\d{4,5})?$/.test(s.trim());
function propose(d, app, entry, script) {
    const id = asId((app.dir === '.' ? basename(d.root) : app.dir) +
        '-' +
        (entry.kind === 'package' ? entry.script : 'python'));
    if (!idPattern.test(id) || d.proposal.recipes.some((r) => r.id === id)) {
        app.review = 'Nome de receita ambíguo.';
        return;
    }
    const p = portHints(script);
    const recipe = {
        id,
        runtime: app.runtime,
        dir: app.dir,
        entry,
        health: { type: 'process' },
        environment: 'local',
        needs: [],
        compose: [],
    };
    if (app.version)
        recipe.version = app.version;
    if (p.length === 1) {
        recipe.port = { value: p[0], mode: 'fixed' };
        recipe.health = { type: 'tcp' };
    }
    d.proposal.recipes.push(recipe);
    app.selected = id;
}
export function stackSummary(raw, file) {
    const services = dict(dict(parseCompose(raw)).services);
    return {
        file,
        services: Object.entries(services)
            .slice(0, 100)
            .flatMap(([name, item]) => {
            if (!declarationName(name))
                return [];
            const v = dict(item);
            const ports = (Array.isArray(v.ports) ? v.ports : [])
                .map((p) => {
                if (typeof p === 'object') {
                    const mapping = dict(p);
                    return [mapping.published, mapping.target].filter(Boolean).join(':');
                }
                return String(p).replace(/^.*:(\d+:\d+(?:\/(?:tcp|udp))?)$/, '$1');
            })
                .filter((p) => /^(?:\d{1,5}:)?\d{1,5}(?:\/(?:tcp|udp))?$/.test(p));
            const deps = Array.isArray(v.depends_on) ? v.depends_on : Object.keys(dict(v.depends_on));
            return [
                {
                    name,
                    ports,
                    depends: deps.filter((x) => typeof x === 'string' && declarationName(x)),
                    health: !!v.healthcheck && !dict(v.healthcheck).disable,
                },
            ];
        }),
    };
}
async function inspectDirectory(d, path, files, inherited) {
    const dir = relative(d.root, path) || '.';
    const read = (name) => (files.has(name) ? textFile(join(path, name)) : Promise.resolve(undefined));
    let manager = inherited;
    if (files.has('package.json')) {
        try {
            const pkg = dict(JSON.parse((await read('package.json')) ?? '{}'));
            manager = selectedManager(pkg, files, inherited);
            const scripts = dict(pkg.scripts);
            const ids = Object.keys(scripts)
                .filter((k) => declarationName(k) &&
                typeof scripts[k] === 'string' &&
                /^(start|dev|serve|watch|preview|worker|api|web|local)(?:$|:)/i.test(k))
                .slice(0, 40);
            const version = numericVersion(((await read('.nvmrc')) ?? (await read('.node-version')))?.trim() ?? dict(pkg.engines).node);
            const commands = ids.map((k) => String(scripts[k])).join(' ');
            const app = {
                dir,
                runtime: 'node',
                multi: !!pkg.workspaces || files.has('pnpm-workspace.yaml'),
                manager,
                version,
                scripts: ids,
                ports: portHints(commands),
                refs: refs(commands),
            };
            d.apps.push(app);
            const safe = ids.filter((k) => ['dev', 'start:dev', 'dev:local', 'start', 'serve', 'worker'].includes(k) &&
                simple(String(scripts[k])));
            const preferred = safe.find((k) => k === 'dev' || k === 'dev:local') ?? (safe.length === 1 ? safe[0] : undefined);
            if (manager && preferred)
                propose(d, app, { kind: 'package', manager, script: preferred }, String(scripts[preferred]));
            else
                app.review = !manager
                    ? 'Lockfiles incompatíveis.'
                    : ids.length
                        ? 'Revise script, ambiente, portas e dependências.'
                        : 'Sem entrada de desenvolvimento declarada.';
        }
        catch {
            d.pending.push(dir + ' • package.json indisponível ou inválido.');
        }
    }
    if (['pyproject.toml', 'requirements.txt', 'Pipfile', 'manage.py', '.python-version', 'uv.lock'].some((f) => files.has(f))) {
        try {
            const text = await read('pyproject.toml');
            const pkg = dict(text ? pyproject(text) : {});
            const project = dict(pkg.project);
            const scripts = dict(project.scripts ?? dict(dict(pkg.tool).poetry).scripts);
            const version = numericVersion((await read('.python-version'))?.trim() ?? project['requires-python']);
            const ids = Object.keys(scripts).filter(declarationName);
            const app = {
                dir,
                runtime: 'python',
                multi: !!dict(dict(pkg.tool).uv).workspace,
                version,
                scripts: ids,
                ports: [],
                refs: [],
            };
            if (files.has('manage.py'))
                app.scripts.push('manage.py');
            if (files.has('uv.lock'))
                app.refs.push('uv');
            if (files.has('poetry.lock'))
                app.refs.push('poetry');
            if (files.has('requirements.txt'))
                app.refs.push('pip');
            d.apps.push(app);
            const entries = Object.entries(scripts).filter(([k, v]) => /^(dev|serve|worker|start)$/i.test(k) &&
                typeof v === 'string' &&
                /^[a-z_]\w*\.__main__:main$/i.test(v));
            if (entries.length === 1)
                propose(d, app, { kind: 'module', name: String(entries[0][1]).split('.__main__')[0] }, '');
            else
                app.review = 'Confirme módulo, ambiente virtual e argumentos de inicialização.';
        }
        catch {
            d.pending.push(dir + ' • pyproject.toml inválido ou indisponível.');
        }
    }
    for (const name of files)
        if (composeName.test(name)) {
            const file = relative(d.root, join(path, name));
            try {
                const stack = stackSummary((await read(name)) ?? '', file);
                if (stack.services.length)
                    d.stacks.push(stack);
                else
                    d.pending.push(file + ' • sem serviços identificáveis.');
            }
            catch {
                d.pending.push(file + ' • Compose precisa de revisão.');
            }
        }
    if (files.has('orca.json') || files.has('orca.yaml'))
        d.orcaFiles.push(dir + ' • configuração Orca detectada');
    const orca = join(path, '.orca');
    if ((await physical(orca)) === orca) {
        if (await exists(join(orca, 'runtime.json')))
            d.orcaFiles.push(relative(d.root, join(orca, 'runtime.json')));
        for (const name of ['config.json', 'config.yaml', 'project.json']) {
            if (!(await exists(join(orca, name))))
                continue;
            try {
                const text = await textFile(join(orca, name), 128 * 1024);
                const parsed = dict(name.endsWith('json') ? JSON.parse(text ?? '{}') : parseCompose(text ?? ''));
                const fields = Object.keys(parsed).filter((k) => ['scripts', 'services', 'hooks', 'setup', 'run', 'commands', 'ports', 'workspaces'].includes(k));
                d.orcaFiles.push(relative(d.root, join(orca, name)) + ' • ' + fields.join(', '));
            }
            catch {
                d.pending.push(dir + ' • configuração Orca não interpretada.');
            }
        }
    }
    return manager;
}
export async function discover(paths, nested = true) {
    const records = new Map(), skipped = [];
    const queue = [];
    const visited = new Set();
    for (const raw of paths) {
        const root = await physical(raw);
        if (!root ||
            root === home ||
            root === '/' ||
            root === join(home, 'Documents') ||
            root === join(home, 'Library') ||
            root.split('/').some((v) => /^\.(?:ssh|aws|gnupg|config|kube|docker|git|npm)$/.test(v))) {
            skipped.push(raw);
            continue;
        }
        queue.push({ path: root, depth: 0 });
    }
    while (queue.length && visited.size < 6400) {
        const job = queue.shift();
        const { path, depth } = job;
        if (visited.has(path))
            continue;
        visited.add(path);
        let entries;
        try {
            if ((await realpath(path)) !== path)
                continue;
            entries = await readdir(path, { withFileTypes: true });
        }
        catch {
            skipped.push(path);
            continue;
        }
        if (entries.length > 2600) {
            skipped.push(path);
            continue;
        }
        const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
        const ownGit = entries.some((e) => e.name === '.git' && !e.isSymbolicLink());
        let owner = job.owner;
        if (!owner || ownGit) {
            if (owner && !nested)
                continue;
            const git = await checkout(path);
            owner = { root: path, git, apps: [], stacks: [], orcaFiles: [], pending: [], proposal: emptyConfig() };
            records.set(path, owner);
            if (nested && git?.root === path) {
                const exe = await program('git');
                if (exe)
                    try {
                        const porcelain = await command(exe, ['-C', path, 'worktree', 'list', '--porcelain', '-z']);
                        for (const entry of porcelain
                            .split('\0')
                            .filter((v) => v.startsWith('worktree '))
                            .slice(0, 40)) {
                            const p = entry.slice(9);
                            if (visited.has(p) || p === home || p === '/' || (await physical(p)) !== p)
                                continue;
                            if (p.startsWith('/private/var/folders/') ||
                                p.startsWith('/private/tmp/') ||
                                p.startsWith(home + '/.local/state/') ||
                                p.split('/').some((v) => /^\.(aws|ssh|gnupg|config|kube|docker|git)$/.test(v))) {
                                if (!paths.includes(p) && !owner.pending.some((x) => x.startsWith('Worktree temporário')))
                                    owner.pending.push('Worktree temporário ou privado fora da descoberta.');
                                continue;
                            }
                            if ((await checkout(p))?.common === git.common)
                                queue.push({ path: p, depth: 0 });
                        }
                    }
                    catch {
                        owner.pending.push('Listagem de worktrees indisponível.');
                    }
            }
        }
        const manager = await inspectDirectory(owner, path, files, ownGit ? undefined : job.manager);
        const containerDir = /^(?:work|worktrees?|apps?|frontend|backend|packages?|services?|projects?|tools|infra|infrastructure|lambdas?|functions?|modules|api|deploy|docker|stacks?|compose|clients?|servers?|platform)$/i.test(basename(path));
        if (depth >= 4 ||
            owner.pending.length > 120 ||
            (depth >= 2 &&
                !ownGit &&
                !containerDir &&
                !files.has('pnpm-workspace.yaml') &&
                !files.has('package.json')))
            continue;
        const candidates = entries
            .filter((e) => e.isDirectory() && !e.isSymbolicLink() && !omit.test(e.name) && safeRelative(e.name))
            .filter((e) => !/^(__tests__|tests?|src|lib|migrations|templates|resources|components|images|locales|config|scripts|tools|infra|infrastructure|mocks?)$/i.test(e.name) || ['infra', 'infrastructure', 'tools'].includes(e.name))
            .sort((a, b) => a.name.localeCompare(b.name));
        if (candidates.length > 150)
            owner.pending.push('Número de subpastas limitado.');
        for (const e of candidates.slice(0, 150))
            queue.push({ path: join(path, e.name), depth: depth + 1, owner, manager });
    }
    if (queue.length)
        skipped.push('Limite global de diretórios alcançado.');
    const output = [...records.values()];
    for (const d of output) {
        d.apps.sort((a, b) => a.dir.localeCompare(b.dir) || a.runtime.localeCompare(b.runtime));
        d.proposal.recipes.sort((a, b) => a.id.localeCompare(b.id));
        validate(d.proposal);
    }
    return { records: output, skipped, visited: visited.size };
}
export async function detect(path) {
    const root = await requireRoot(path);
    const found = await discover([root], false);
    const d = found.records.find((r) => r.root === root);
    if (!d)
        throw new DocaError('invalid_root', 'A pasta selecionada não pode ser analisada.');
    return d;
}

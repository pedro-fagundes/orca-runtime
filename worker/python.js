import { readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { pyproject } from "./dependencies.js";
import { command } from "./tools.js";
import { DocaError, exists, hash, textFile } from "./storage.js";
const normal = (s) => s.toLowerCase().replace(/[-_.]+/g, '-');
const declarations = ['pyproject.toml', 'requirements.txt', '.python-version'];
async function sources(dir) {
    return Promise.all(declarations.map((name) => textFile(join(dir, name))));
}
export async function pythonSignature(dir) {
    return hash(JSON.stringify((await sources(dir)).map((x) => (x === undefined ? null : hash(x)))));
}
export function requirements(project, file) {
    const names = new Set();
    let skipped = 0;
    const add = (line) => {
        if (typeof line !== 'string') {
            skipped++;
            return;
        }
        const text = line.trim().replace(/\s+#.*$/, '');
        if (!text || text.startsWith('#'))
            return;
        const hit = /^([a-z\d](?:[a-z\d._-]*[a-z\d])?)(?:\[[\w, .-]+\])?(?:\s*[<>=~!][\d\w., +<>=~!*-]+)?$/i.exec(text);
        if (!hit) {
            skipped++;
            return;
        }
        names.add(normal(hit[1]));
    };
    let pkg;
    try {
        pkg = project ? pyproject(project) : undefined;
    }
    catch {
        throw new DocaError('invalid_file', 'Revise o pyproject.toml desta receita.');
    }
    const deps = pkg?.project?.dependencies;
    if (Array.isArray(deps))
        deps.forEach(add);
    else if (pkg?.tool?.poetry?.dependencies) {
        for (const [name, spec] of Object.entries(pkg.tool.poetry.dependencies)) {
            if (name === 'python')
                continue;
            if (typeof spec !== 'string') {
                skipped++;
                continue;
            }
            add(name);
        }
    }
    if (file)
        file.split(/\r?\n/).forEach(add);
    return { names, skipped };
}
// The probe uses only the standard library. Do not import the user's modules or process site hooks.
const envPaths = [
    'import sysconfig,sys,json',
    'print(json.dumps([sysconfig.get_path(k) for k in ("stdlib","platstdlib","purelib","platlib")]+[sys.version_info.minor]))',
].join('\n');
async function layout(file, virtual) {
    let result;
    try {
        result = JSON.parse(await command(file, ['-I', '-S', '-B', '-c', envPaths]));
    }
    catch { }
    if (!Array.isArray(result) ||
        result.length !== 5 ||
        !result.slice(0, 4).every((p) => typeof p === 'string' && isAbsolute(p)) ||
        !Number.isSafeInteger(result[4]))
        throw new DocaError('python_layout', 'Não foi possível verificar os módulos do Python.', 'Revise o interpretador ou o ambiente virtual.');
    const lib = dirname(dirname(file));
    const paths = virtual
        ? [
            join(lib, 'lib', 'python3.' + result[4], 'site-packages'),
            join(lib, 'lib', 'python3.' + result[4] + 't', 'site-packages'),
        ]
        : result.slice(2, 4);
    return { stdlib: new Set(result.slice(0, 2)), dirs: new Set(paths) };
}
async function moduleFound(name, dirs, main) {
    const path = name.split('.');
    if (path.some((p) => !/^[a-z_]\w*$/i.test(p)))
        return false;
    for (const dir of dirs) {
        const base = join(dir, ...path);
        if ((await exists(base + '.py')) || (await exists(join(base, main ? '__main__.py' : '__init__.py'))))
            return true;
    }
    return false;
}
export async function pythonCheck(file, virtual, dir, entry) {
    const [project, list] = await sources(dir);
    const { names, skipped } = requirements(project, list);
    const layoutInfo = await layout(file, virtual);
    const supplied = new Set();
    for (const dir of layoutInfo.dirs) {
        if (!(await exists(dir)))
            continue;
        for (const name of await readdir(dir)) {
            const info = /^(.+?)-\d[^/]*\.(?:dist-info|egg-info)$/.exec(name);
            if (info)
                supplied.add(normal(info[1]));
        }
    }
    const missing = [...names].filter((name) => !supplied.has(name)).length;
    if (missing)
        throw new DocaError('dependencies_missing', missing + ' dependências Python sem distribuição instalada.', 'Prepare o ambiente da receita. Verifique as distribuições locais ou editáveis.');
    if (entry.kind === 'module') {
        const locations = new Set([dir, ...layoutInfo.stdlib, ...layoutInfo.dirs]);
        const ok = await moduleFound(entry.name, locations, true);
        const target = entry.target?.split(':')[0];
        if (!ok || (target && !(await moduleFound(target, locations, false))))
            throw new DocaError('missing_module', 'Módulo de entrada ou alvo ASGI não localizado.', 'Confira o diretório da receita, o módulo e o ambiente virtual.');
    }
    return { virtual, checked: names.size, skipped };
}

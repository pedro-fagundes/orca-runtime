import { join, dirname } from 'node:path';
import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { atomic, encode, hash, hostId, keyFor, secureDir, revision, statePath, textFile, requireRoot, exists, save, DocaError, fail, } from "./storage.js";
import { checkout, inside, parallel, physical } from "./tools.js";
import { pythonSignature } from "./python.js";
import { stackSummary } from "./discovery.js";
import { validate, safeRelative } from "./schema.js";
const fileFor = (root) => statePath('projects', keyFor(root) + '.json');
export async function scopedDir(root, dir) {
    const path = join(root, dir);
    if (!safeRelative(dir) || !inside(root, path) || (await physical(path)) !== path)
        throw new DocaError('unsafe_path', 'Pasta de receita ausente ou vinculada fora do checkout.');
    return path;
}
export async function scopedFile(root, file) {
    if (!safeRelative(file))
        throw new DocaError('unsafe_path', 'Caminho de arquivo não permitido.');
    const dest = join(root, file);
    if (!inside(root, dest) ||
        !(await exists(dest)) ||
        (await realpath(dest)) !== dest ||
        !(await stat(dest)).isFile())
        throw new DocaError('unsafe_path', 'Arquivo ausente ou redirecionado.');
    return dest;
}
function parseRecord(raw, root) {
    let rec;
    try {
        rec = JSON.parse(raw);
    }
    catch {
        throw new DocaError('invalid_json', 'Cadastro ilegível preservado.');
    }
    if (rec?.version !== 1 ||
        rec.host !== hostId() ||
        !rec.root ||
        (root && rec.root !== root) ||
        !['detected', 'reviewed'].includes(rec.mode))
        throw new DocaError('foreign_record', 'O cadastro pertence a outro host ou checkout.');
    validate(rec.config);
    return rec;
}
export async function record(root) {
    const text = await textFile(fileFor(root), 2 * 1024 * 1024);
    return { value: text === undefined ? undefined : parseRecord(text, root), revision: revision(text) };
}
export async function records() {
    const dir = statePath('projects');
    if (!(await exists(dir)))
        return [];
    await secureDir(dir);
    const names = (await readdir(dir)).filter((n) => /^[a-f0-9]{32}\.json$/.test(n)).sort();
    return parallel(names, 6, async (n) => parseRecord((await textFile(join(dir, n), 2 * 1024 * 1024))));
}
export async function register(d) {
    const root = await requireRoot(d.root);
    const previous = await record(root);
    if (previous.value?.mode === 'reviewed')
        return { root, result: 'manual preservado' };
    const { proposal, root: _, ...detection } = d;
    const rec = {
        version: 1,
        host: hostId(),
        root,
        mode: 'detected',
        config: validate(proposal),
        detection,
    };
    await secureDir(dirname(fileFor(root)));
    const changed = await atomic(fileFor(root), encode(rec), previous.revision);
    return { root, result: changed ? 'cadastrado' : 'inalterado', recipes: proposal.recipes.length };
}
export async function inspectRecipe(root, r) {
    const dir = await scopedDir(root, r.dir);
    const entry = r.entry;
    let text;
    if (entry.kind === 'package') {
        const data = await textFile(await scopedFile(dir, 'package.json'));
        let pkg;
        try {
            pkg = JSON.parse(data ?? '');
        }
        catch {
            throw new DocaError('invalid_file', 'Manifesto inválido.');
        }
        const command = pkg?.scripts?.[entry.script];
        if (!Object.hasOwn(pkg?.scripts ?? {}, entry.script) || typeof command !== 'string' || !command.trim())
            throw new DocaError('missing_script', 'O script selecionado não existe neste pacote.');
        text = data;
    }
    else if (entry.kind === 'file') {
        text = (await textFile(await scopedFile(dir, entry.path), 1024 * 1024));
    }
    else {
        const files = new Set();
        for (const moduleName of [entry.name, entry.target?.split(':')[0]]) {
            if (!moduleName)
                continue;
            const segments = moduleName.split('.');
            const base = segments.join('/');
            files.add(base + '.py');
            files.add(base + '/__main__.py');
            for (let i = 1; i <= segments.length; i++)
                files.add(segments.slice(0, i).join('/') + '/__init__.py');
        }
        const inputs = [];
        for (const path of files) {
            if (!(await exists(join(dir, path))))
                continue;
            const value = await textFile(await scopedFile(dir, path), 1024 * 1024);
            if (value === undefined)
                throw new DocaError('conflict', 'A entrada Python mudou durante a revisão.');
            inputs.push(path, hash(value));
        }
        text = JSON.stringify([entry, inputs]);
    }
    const python = r.runtime === 'python' ? await pythonSignature(dir) : undefined;
    return { dir, signature: hash(text), ...(python ? { python } : {}) };
}
export async function fingerprint(root, config) {
    const git = await checkout(root);
    const inputs = await parallel(config.recipes, 4, (r) => inspectRecipe(root, r));
    const stacks = await parallel(config.resources, 3, async (r) => {
        const file = await scopedFile(root, r.file);
        const raw = (await textFile(file));
        const info = stackSummary(raw, r.file).services.find((s) => s.name === r.service);
        if (!info || !info.ports.some((p) => p.replace(/\/tcp$/, '') === r.published + ':' + r.internal))
            throw new DocaError('invalid_compose', 'Serviço ou mapeamento TCP não confirmado no Compose.');
        return hash(raw);
    });
    return hash(encode({ root, git, config, inputs, stacks }));
}
export async function trusted(root) {
    const { value } = await record(root);
    if (!value || value.mode !== 'reviewed' || value.fingerprint !== (await fingerprint(root, value.config)))
        throw new DocaError('review_required', 'Confirme a receita e a revisão deste checkout.', 'Compare a configuração e aplique a revisão escolhida.');
    return value;
}
export async function projectFileAvailable(root) {
    const dir = join(root, '.orca');
    if ((await physical(dir)) !== dir)
        return false;
    const file = join(dir, 'runtime.json');
    try {
        const info = await lstat(file);
        return info.isFile() && info.size <= 256 * 1024;
    }
    catch {
        return false;
    }
}
export async function projectConfig(root) {
    const dir = join(root, '.orca');
    if ((await exists(dir)) && (await physical(dir)) !== dir)
        fail('unsafe_path', 'Pasta .orca inválida.');
    const path = join(dir, 'runtime.json');
    const data = await textFile(path, 256 * 1024);
    if (data === undefined)
        return { path, revision: 'absent', raw: undefined, value: undefined };
    let value;
    try {
        value = validate(JSON.parse(data));
    }
    catch {
        throw new DocaError('invalid_file', 'Arquivo .orca/runtime.json inválido ou incompatível. Conteúdo preservado.');
    }
    return { path, revision: revision(data), raw: data, value };
}
export function diff(before, after) {
    const changes = [];
    for (const kind of ['recipes', 'resources', 'databases']) {
        const src = before?.[kind] ?? [], dest = after[kind];
        for (const id of new Set([...src, ...dest].map((x) => x.id))) {
            const a = src.find((x) => x.id === id), b = dest.find((x) => x.id === id);
            if (encode(a) !== encode(b))
                changes.push({ kind, id, op: !a ? 'add' : !b ? 'remove' : 'change', before: a, after: b });
        }
    }
    return changes;
}
export async function preview(root, input) {
    const config = validate(input);
    const current = await record(root);
    const proof = await fingerprint(root, config);
    const value = {
        version: 1,
        host: hostId(),
        root,
        mode: 'reviewed',
        config,
        fingerprint: proof,
    };
    return {
        revision: current.revision,
        confirm: hash(encode([current.revision, value])),
        changes: diff(current.value?.config, config),
        value,
    };
}
export async function apply(root, input, expected, confirm) {
    const p = await preview(root, input);
    if (expected !== p.revision || confirm !== p.confirm)
        throw new DocaError('conflict', 'A configuração ou o checkout mudou. Refaça a prévia.');
    const path = fileFor(root);
    await secureDir(dirname(path));
    const before = await textFile(path, 2 * 1024 * 1024);
    const body = encode(p.value);
    if (before !== body && before !== undefined)
        await save(statePath('backups', keyFor(root) + '-' + p.revision + '.json'), parseRecord(before, root));
    const changed = await atomic(path, body, p.revision);
    return { revision: revision(body), previous: p.revision, changed };
}
export async function restoreLocal(root, expected, previous) {
    const path = fileFor(root);
    if (previous !== 'absent' && !/^[a-f0-9]{64}$/.test(previous))
        fail('invalid_params', 'Informe uma revisão de backup válida.');
    const body = previous === 'absent'
        ? undefined
        : await textFile(statePath('backups', keyFor(root) + '-' + previous + '.json'), 2 * 1024 * 1024);
    if (revision(body) !== previous)
        fail('missing_backup', 'A revisão de backup não foi localizada.');
    if (body)
        parseRecord(body, root);
    const current = await textFile(path, 2 * 1024 * 1024);
    if (!current || revision(current) !== expected)
        fail('conflict', 'O cadastro local foi alterado.');
    await save(statePath('backups', keyFor(root) + '-' + expected + '.json'), parseRecord(current, root));
    return { revision: previous, changed: await atomic(path, body, expected) };
}
export async function exportPlan(root) {
    const current = await record(root);
    if (!current.value)
        throw new DocaError('missing', 'Nenhuma receita configurada.');
    const target = await projectConfig(root);
    const next = encode(current.value.config);
    return {
        revision: target.revision,
        changes: diff(target.value, current.value.config),
        confirm: hash(encode([root, current.revision, target.revision, next])),
        next,
    };
}
export async function exportProject(root, expected, confirm) {
    const plan = await exportPlan(root);
    const t = await projectConfig(root);
    if (plan.revision !== expected || plan.confirm !== confirm || expected !== t.revision)
        fail('conflict', 'A prévia do arquivo está desatualizada.');
    await mkdir(dirname(t.path), { mode: 0o700, recursive: true });
    if (t.raw !== undefined && t.raw !== plan.next) {
        const file = statePath('backups', keyFor(root) + '-file-' + t.revision + '.json');
        await secureDir(dirname(file));
        if (!(await exists(file)))
            await atomic(file, t.raw, 'absent');
    }
    return {
        changed: await atomic(t.path, plan.next, expected),
        previous: t.revision,
        revision: revision(plan.next),
    };
}
export async function restoreProject(root, expected, previous) {
    const t = await projectConfig(root);
    if (t.revision !== expected || !t.raw)
        throw new DocaError('conflict', 'O arquivo do projeto foi alterado.');
    if (previous !== 'absent' && !/^[a-f0-9]{64}$/.test(previous))
        fail('invalid_params', 'Revisão inválida.');
    const body = previous === 'absent'
        ? undefined
        : await textFile(statePath('backups', keyFor(root) + '-file-' + previous + '.json'));
    if (revision(body) !== previous)
        fail('missing_backup', 'Backup não localizado.');
    if (body !== undefined)
        validate(JSON.parse(body));
    const backup = statePath('backups', keyFor(root) + '-file-' + expected + '.json');
    await secureDir(dirname(backup));
    if (!(await exists(backup)))
        await atomic(backup, t.raw, 'absent');
    return { changed: await atomic(t.path, body, expected), revision: previous };
}

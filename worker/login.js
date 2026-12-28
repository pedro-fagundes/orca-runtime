import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname, isAbsolute } from 'node:path';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { view } from "./client.js";
import { live } from "./control.js";
import { version } from "./model.js";
import { atomic, DocaError, encode, exists, hash, hostId, revision, secureDir, statePath, textFile, } from "./storage.js";
import { environment, home, program, user } from "./tools.js";
export const label = 'io.github.pedro-fagundes.doca';
const domain = 'gui/' + user.uid;
const conflict = () => new DocaError('conflict', 'Instalação ausente, modificada ou de outra origem.', 'Confira o agente de login e peça uma nova prévia. Os arquivos foram preservados.');
const failure = () => new DocaError('launchd', 'O macOS não confirmou a operação.', 'Confira a sessão gráfica, os itens de início permitidos e o estado do supervisor.');
const xml = (v) => v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
export function buildPlist(node, script) {
    if ([node, script].some((v) => typeof v !== 'string' || !isAbsolute(v) || /[\x00-\x1f]/.test(v)))
        throw conflict();
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0"><dict>',
        '<key>Label</key><string>' + label + '</string>',
        '<key>ProgramArguments</key><array>',
        '<string>' + xml(node) + '</string>',
        '<string>' + xml(script) + '</string>',
        '<string>--foreground</string>',
        '</array>',
        '<key>RunAtLoad</key><true/>',
        '<key>KeepAlive</key><true/>',
        '<key>ThrottleInterval</key><integer>15</integer>',
        '<key>ProcessType</key><string>Background</string>',
        '<key>ExitTimeOut</key><integer>40</integer>',
        '</dict></plist>',
        '',
    ].join('\n');
}
function launchctl(args) {
    return new Promise((resolve, reject) => {
        const p = spawn('/bin/launchctl', args, {
            shell: false,
            stdio: 'ignore',
            timeout: 10000,
            env: environment(),
            cwd: '/',
        });
        p.once('error', () => reject(failure()));
        p.once('exit', (code) => (code === null ? reject(failure()) : resolve(code)));
    });
}
const system = {
    async loaded() {
        const status = await launchctl(['print', domain + '/' + label]);
        if (status === 0)
            return true;
        if (status === 113)
            return false;
        throw failure();
    },
    async set(op, file) {
        const status = await launchctl([op === 'install' ? 'bootstrap' : 'bootout', domain, file]);
        if (status !== 0)
            throw failure();
    },
    snapshot: view,
};
export async function login(action, confirm, sys = system) {
    if (process.platform !== 'darwin' && sys === system)
        throw failure();
    if (!['status', 'install', 'remove'].includes(action) || (action === 'status' && confirm !== undefined))
        throw new DocaError('invalid_params', 'Use supervisor status, install ou remove.');
    const folder = join(home, 'Library', 'LaunchAgents'), file = join(folder, label + '.plist');
    const marker = statePath('launch.json');
    const installed = await textFile(file), raw = await textFile(marker);
    let saved;
    if (raw) {
        try {
            saved = JSON.parse(raw);
        }
        catch {
            throw conflict();
        }
    }
    const loaded = await sys.loaded();
    const snap = await sys.snapshot();
    const own = !!(saved &&
        saved.name === label &&
        saved.host === hostId() &&
        installed &&
        saved.proof === hash(installed) &&
        buildPlist(saved.node, saved.script) === installed);
    const busy = snap.runs.some((r) => live(r.status) || !!r.issue) || snap.resources.length > 0;
    const active = {
        online: snap.online,
        pid: snap.supervisor,
        version: snap.version,
        dedicated: snap.persistent ?? false,
        issue: snap.issue,
        busy,
    };
    const state = {
        label,
        installed: installed !== undefined,
        managed: own,
        loaded,
        file,
        active,
        installedVersion: own ? saved?.version : undefined,
    };
    if (action === 'status')
        return state;
    if (action === 'install' ? installed !== undefined || raw !== undefined || loaded : !own)
        throw conflict();
    const node = action === 'install' ? await program('node') : saved.node;
    if (!node)
        throw new DocaError('missing_node', 'Instale Node para o supervisor.');
    const script = action === 'install' ? fileURLToPath(new URL('./supervisor.js', import.meta.url)) : saved.script;
    const content = buildPlist(node, script);
    const next = { name: label, host: hostId(), version, node, script, proof: hash(content) };
    const token = hash(encode([action, hostId(), version, revision(installed), revision(raw), next, loaded]));
    const blocked = busy ||
        !!snap.issue ||
        (action === 'install' && snap.online) ||
        (action === 'remove' && loaded && snap.online && !snap.persistent);
    if (confirm === undefined)
        return {
            action,
            preview: true,
            state,
            script,
            node,
            blocked,
            confirm: blocked ? undefined : token,
            policy: 'Supervisor individual no login. Nenhuma aplicação ou credencial é retomada automaticamente.',
        };
    if (blocked)
        throw new DocaError('in_use', 'O supervisor ou seus recursos ainda estão em uso.', 'Confira o estado das execuções e aguarde a saída da instância sob demanda.');
    if (token !== confirm)
        throw conflict();
    const library = dirname(folder);
    if ((await realpath(library)) !== library)
        throw conflict();
    if (action === 'install' && !(await exists(folder)))
        await mkdir(folder, { mode: 0o700 });
    const info = await lstat(folder);
    if (!info.isDirectory() || info.uid !== user.uid || (await realpath(folder)) !== folder)
        throw conflict();
    await secureDir();
    if (action === 'install') {
        const source = await lstat(script);
        if (!source.isFile() ||
            source.uid !== user.uid ||
            source.mode & 0o022 ||
            (await realpath(script)) !== script)
            throw conflict();
        await atomic(marker, encode(next), 'absent');
        try {
            await atomic(file, content, 'absent');
        }
        catch (e) {
            await atomic(marker, undefined, revision(encode(next)));
            throw e;
        }
        try {
            await sys.set('install', file);
            if (!(await sys.loaded()))
                throw failure();
        }
        catch (e) {
            if (!(await sys.loaded())) {
                await atomic(file, undefined, revision(content));
                await atomic(marker, undefined, revision(encode(next)));
            }
            throw e;
        }
    }
    else {
        if (loaded) {
            if ((await textFile(file)) !== installed || (await textFile(marker)) !== raw)
                throw conflict();
            await sys.set('remove', file);
            if (await sys.loaded())
                throw failure();
        }
        await atomic(file, undefined, revision(installed));
        await atomic(marker, undefined, revision(raw));
    }
    return { action, changed: true, state: await loginStatus(sys) };
}
async function loginStatus(sys) {
    return login('status', undefined, sys);
}
export async function supervisorCommand(args) {
    const [action = 'status', option, token] = args;
    if (args.length > 1 && (args.length !== 3 || option !== '--confirm' || !/^[a-f0-9]{64}$/.test(token)))
        throw new DocaError('invalid_params', 'Use --confirm com o código da prévia.');
    return login(action, token);
}

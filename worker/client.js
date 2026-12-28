import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { DocaError, exists, readJSON, secureDir, statePath } from "./storage.js";
import { program, environment, home, user } from "./tools.js";
import { version } from "./model.js";
import { pending } from "./recovery.js";
export const socketPath = () => statePath('control.sock');
export const ledgerPath = () => statePath('runs.json');
const offline = () => new DocaError('offline', 'Supervisor local indisponível.', 'Reabra a prévia para iniciar o supervisor sob demanda.');
async function send(control) {
    const path = socketPath();
    if (!(await exists(path)))
        throw offline();
    await secureDir();
    const stat = await lstat(path);
    if (!stat.isSocket() || stat.uid !== user.uid || stat.mode & 0o077)
        throw new DocaError('unsafe_path', 'Socket local sem proteção de usuário.');
    return new Promise((resolve, reject) => {
        const socket = createConnection(path);
        let raw = '', done = false;
        const finish = (err, value) => {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            socket.destroy();
            if (err)
                reject(err);
            else
                resolve(value);
        };
        const timer = setTimeout(() => finish(new DocaError('timeout', 'Operação sem resposta.', 'Consulte o mesmo ID de operação antes de repetir.')), control.op === 'status' ? 2200 : 55000);
        socket.setEncoding('utf8');
        socket.once('connect', () => socket.write(JSON.stringify({ version, control }) + '\n'));
        socket.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 2 * 1024 * 1024)
                return finish(new DocaError('too_large', 'Resposta local muito grande.'));
            if (raw.includes('\n')) {
                try {
                    const response = JSON.parse(raw);
                    if (response.ok)
                        finish(undefined, response.result);
                    else
                        finish(new DocaError(response.error.code, response.error.message, response.error.action));
                }
                catch {
                    finish(offline());
                }
            }
        });
        socket.on('error', () => finish(offline()));
        socket.on('close', () => finish(offline()));
    });
}
let starting;
async function launchSupervisor() {
    await secureDir();
    const exe = await program('node');
    if (!exe)
        throw new DocaError('missing_node', 'Node indisponível para o supervisor.');
    if (Buffer.byteLength(socketPath()) > 102)
        throw new DocaError('invalid_root', 'O caminho do socket excede o limite do macOS.');
    const child = spawn(exe, [fileURLToPath(new URL('./supervisor.js', import.meta.url))], {
        detached: true,
        stdio: 'ignore',
        cwd: home,
        env: environment(),
    });
    child.on('error', () => { });
    child.unref();
    for (let i = 0; i < 50; i++) {
        await pause(80);
        try {
            await send(statusRequest());
            return;
        }
        catch (e) {
            if (e instanceof DocaError && e.code !== 'offline')
                throw e;
        }
    }
    throw offline();
}
export const statusRequest = () => ({
    op: 'status',
    origin: 'panel',
    owner: 'local',
    request: randomUUID(),
    root: home,
});
export const control = (request) => dispatch(request);
export const grant = async (grant) => {
    await dispatch({ op: 'grant', grant });
};
export const withdraw = async (version) => {
    try {
        await send({ op: 'withdraw', version });
    }
    catch (e) {
        if (!(e instanceof DocaError) || e.code !== 'offline')
            throw e;
    }
};
async function dispatch(request) {
    try {
        return await send(request);
    }
    catch (e) {
        if (!(e instanceof DocaError) ||
            e.code !== 'offline' ||
            !['plan', 'start', 'restart', 'grant', 'recover'].includes(request.op))
            throw e;
        starting ??= launchSupervisor().finally(() => {
            starting = undefined;
        });
        await starting;
        return send(request);
    }
}
export async function view() {
    try {
        return (await send(statusRequest())).view;
    }
    catch (e) {
        const previous = await readJSON(ledgerPath());
        const issue = e instanceof DocaError && e.code !== 'offline' ? e.message : undefined;
        return {
            online: false,
            runs: (previous?.runs ?? []).map((r) => ['ready', 'starting', 'unhealthy', 'stopping'].includes(r.status)
                ? { ...r, status: 'interrupted', reason: 'Supervisor desconectado. Verifique o processo.' }
                : r),
            resources: previous?.resources?.map((r) => ({
                ...r,
                transport: false,
                destination: null,
                cause: 'Sem confirmação do supervisor.',
            })) ?? [],
            recovery: previous?.receipts?.map(pending) ?? previous?.recovery,
            issue: issue ?? previous?.issue,
            lastCheck: previous?.lastCheck,
        };
    }
}

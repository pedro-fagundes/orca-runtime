import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { StringDecoder } from 'node:string_decoder';
import { environment, program } from "./tools.js";
import { managedGroup, sameIdentity } from "./processes.js";
import { httpReady, listeners, owners } from "./network.js";
import { DocaError } from "./storage.js";
export function scrub(input, values = []) {
    let line = input.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '');
    for (const value of values)
        if (value.length)
            line = line.replaceAll(value, '[oculto]');
    if (/(?:aws_(?:secret|access|session)|(?:secret|passwd|password|credential|authorization|token|private[_ -]?key|api[-_]?key|cookie|database_url|access[_ -]?key|signature)\b|bearer\s+|(?:AKIA|ASIA)[A-Z0-9]{16}|[\w+.-]+:\/\/[^\s/]*@)/i.test(line))
        return '[linha sensível omitida]';
    return line
        .replace(/[A-Za-z0-9_+/=-]{35,}/g, '[oculto]')
        .replace(/([?&][^=\s]+)=\S+/g, '$1=[oculto]')
        .slice(0, 900);
}
export function capture(push, values = []) {
    return (source) => {
        let tail = '', privateBlock = false, oversized = false;
        const decoder = new StringDecoder('utf8');
        const emit = (line) => {
            if (/-----BEGIN/i.test(line))
                privateBlock = true;
            const omit = privateBlock || oversized;
            if (/-----END/i.test(line))
                privateBlock = false;
            push({ at: Date.now(), source, text: omit ? '[bloco omitido]' : scrub(line, values) });
            oversized = false;
        };
        return {
            data(chunk) {
                const lines = (tail + decoder.write(chunk)).split(/\r?\n/);
                tail = lines.pop();
                for (const line of lines)
                    emit(line);
                if (tail.length > 8192) {
                    oversized = true;
                    tail = tail.slice(-100);
                }
            },
            end() {
                tail += decoder.end();
                if (tail)
                    emit(tail);
                tail = '';
            },
        };
    };
}
export async function launch(invocation, push, values = [], deadline) {
    const node = await program('node');
    if (!node)
        throw new DocaError('missing_node', 'Instale Node 22.18 ou superior para o supervisor.');
    const child = spawn(node, [fileURLToPath(new URL('./guard.js', import.meta.url))], {
        cwd: invocation.cwd,
        detached: true,
        shell: false,
        env: environment(),
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const read = capture(push, values);
    for (const source of ['stdout', 'stderr']) {
        const sink = read(source);
        child[source].on('data', sink.data).on('end', sink.end);
    }
    const managed = {
        child,
        identity: { pid: -1, group: -1, started: '', ppid: process.pid },
        main: -1,
        alive: false,
    };
    try {
        const startup = await new Promise((resolve, reject) => {
            const rejectStart = () => reject(new DocaError('spawn_failed', 'A aplicação não iniciou. Confira o executável e o diretório.'));
            const timer = setTimeout(rejectStart, 5000);
            child.on('error', () => {
                clearTimeout(timer);
                rejectStart();
            });
            child.once('exit', () => {
                managed.alive = false;
                clearTimeout(timer);
                rejectStart();
            });
            child.on('message', (msg) => {
                if (msg.type === 'spawn') {
                    managed.alive = true;
                    clearTimeout(timer);
                    resolve(msg.pid);
                }
                if (msg.type === 'exit' || msg.type === 'error') {
                    managed.exit = 'Saída ' + (msg.signal ?? msg.code ?? 'inesperada');
                    managed.alive = false;
                    clearTimeout(timer);
                    rejectStart();
                }
            });
            child.send({ op: 'start', invocation, deadline }, (error) => {
                if (error)
                    rejectStart();
            });
        });
        const identity = (await managedGroup(child.pid)).get(child.pid);
        if (!identity || identity.group !== child.pid || identity.ppid !== process.pid)
            throw new DocaError('identity', 'Não foi possível verificar o grupo iniciado.');
        const { pid, ppid, group, started } = identity;
        managed.identity = { pid, ppid, group, started };
        managed.main = startup;
        return managed;
    }
    catch (e) {
        if (child.connected)
            child.disconnect();
        throw e;
    }
}
export async function stopManaged(m, port) {
    const { child, identity } = m;
    const old = (await managedGroup(identity.group)).get(identity.pid);
    if (old && child.connected) {
        if (child.pid !== identity.pid ||
            child.exitCode !== null ||
            child.signalCode !== null ||
            !sameIdentity(identity, old) ||
            old.ppid !== process.pid ||
            old.pid !== old.group)
            throw new DocaError('identity', 'Identidade divergente. Nenhum sinal enviado.', 'Revise a árvore e o listener na visão de portas.');
        child.send({ op: 'stop' }, () => { });
    }
    for (let i = 0; i < 55; i++) {
        const table = await managedGroup(identity.group);
        if (![...table.values()].some((p) => p.group === identity.group)) {
            if (port) {
                const occupants = owners(await listeners(), port);
                if (occupants.length)
                    throw new DocaError('port_busy', 'A execução saiu, mas a porta ' + port + ' continua ocupada pelo PID ' + occupants[0].pid + '.');
            }
            return;
        }
        await wait(90);
    }
    throw new DocaError('stop_failed', 'O grupo não confirmou a saída. Confira os processos ativos.');
}
export async function readiness(m, run, step, table) {
    if (!m.alive || !m.child.connected || m.exit)
        return false;
    const rows = table ?? (run.port ? await listeners() : await managedGroup(m.identity.group));
    if (!sameIdentity(m.identity, rows.get(m.identity.pid)))
        return false;
    const members = [...rows.values()].filter((p) => p.group === m.identity.group && p.pid !== m.identity.pid);
    run.processes = members.map((p) => p.pid);
    if (!members.some((p) => p.pid === m.main))
        return false;
    if (!run.port)
        return step.recipe.health.type === 'process';
    const listening = owners(rows, run.port);
    const owner = listening.find((p) => run.processes.includes(p.pid));
    run.listener = owner?.pid;
    if (!owner || listening.some((p) => p.group !== m.identity.group))
        return false;
    if (step.recipe.health.type !== 'http')
        return true;
    const ready = await httpReady(run.port, step.recipe.health.path);
    run.url = 'http://127.0.0.1:' + run.port + step.recipe.health.path;
    return ready;
}
export async function waitReady(m, run, step, check) {
    await wait(180);
    for (let i = 0; i < 46; i++) {
        check();
        if (m.exit || !m.alive)
            throw new DocaError('exited', 'Aplicação encerrou durante a partida.');
        if (await readiness(m, run, step)) {
            check();
            return;
        }
        await wait(200);
    }
    throw new DocaError('not_ready', 'A aplicação não satisfez o critério de prontidão no prazo.');
}

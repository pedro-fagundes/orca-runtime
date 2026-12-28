import { basename } from 'node:path';
import { command, user } from "./tools.js";
export const identify = (name) => {
    if (/^(node|nodejs)$/i.test(name))
        return 'node';
    if (/^python(w|[0-9.]+)?$/i.test(name))
        return 'python';
    if (/^node_repl$/.test(name))
        return 'aux';
    if (/^(ssh|autossh|session-manager(-plugin|-)?)$/.test(name))
        return 'tunnel';
    return 'other';
};
export const sameIdentity = (a, b) => !!b && a.pid === b.pid && a.group === b.group && a.started === b.started;
export function parsePs(raw, uid) {
    const table = new Map();
    for (const line of raw.split('\n')) {
        const f = line.trim().split(/\s+/);
        if (f.length < 13 || +f[0] !== uid || !Number.isSafeInteger(+f[1]) || +f[1] < 1)
            continue;
        const [pid, ppid, group] = f.slice(1, 4).map(Number);
        const name = f.slice(12).join(' ');
        if (!name || !Number.isInteger(group) || !Number.isFinite(+f[11]))
            continue;
        table.set(pid, {
            pid,
            ppid,
            group,
            tty: f[4],
            started: f.slice(5, 10).join(' '),
            cpu: +f[10],
            rss: +f[11],
            name,
            kind: identify(name),
            children: [],
            listeners: [],
        });
    }
    for (const p of table.values())
        table.get(p.ppid)?.children.push(p.pid);
    return table;
}
const psFormat = 'uid=,pid=,ppid=,pgid=,tty=,lstart=,pcpu=,rss=,ucomm=';
export async function ps(signal) {
    const raw = await command('/bin/ps', ['-U', String(user.uid), '-o', psFormat], signal);
    const table = parsePs(raw, user.uid);
    if (!table.size)
        throw new Error('macOS não retornou processos do usuário.');
    return table;
}
// Only for groups created by this supervisor. Inventory and port ownership need the full table.
export async function managedGroup(group) {
    if (!Number.isSafeInteger(group) || group <= 1)
        throw new Error('Grupo de execução inválido.');
    if (process.platform !== 'darwin')
        return ps();
    // macOS ps takes the union of -g and -p. Include the caller as a positive control even
    // after the group exits, plus the original leader PID so a changed PGID fails identity checks.
    const pids = process.pid === group ? String(group) : process.pid + ',' + group;
    const raw = await command('/bin/ps', ['-g', String(group), '-p', pids, '-o', psFormat]);
    const rows = parsePs(raw, user.uid);
    if (!rows.has(process.pid))
        throw new Error('Não foi possível conferir o grupo de execução.');
    if (rows.get(process.pid)?.group !== group && process.pid !== group)
        rows.delete(process.pid);
    return rows;
}
export function attachFiles(table, raw) {
    let cur, fd = '';
    for (const line of raw.split('\n')) {
        if (line.startsWith('p'))
            cur = table.get(+line.slice(1));
        if (line.startsWith('f'))
            fd = line.slice(1);
        if (!cur || line[0] !== 'n')
            continue;
        const value = line.slice(1);
        if (fd === 'cwd' && value.startsWith('/'))
            cur.cwd = value;
        if (fd === 'txt' && value.startsWith('/') && !cur.executable && basename(value).startsWith(cur.name)) {
            cur.executable = value;
            cur.name = basename(value);
            cur.kind = identify(cur.name);
        }
    }
}
export function attachListeners(table, raw) {
    let cur;
    for (const line of raw.split('\n')) {
        if (line.startsWith('p'))
            cur = table.get(+line.slice(1));
        if (cur && /^n.+:\d+$/.test(line) && !cur.listeners.includes(line.slice(1)))
            cur.listeners.push(line.slice(1));
    }
}
export function tcp(signal) {
    return command('/usr/sbin/lsof', ['-nP', '-a', '-u', String(user.uid), '-iTCP', '-sTCP:LISTEN', '-Fpn'], signal, 4000, true);
}
export async function readProcesses(warnings, signal) {
    if (process.platform !== 'darwin')
        throw new Error('Esta coleta requer macOS.');
    const [list, ports] = await Promise.allSettled([ps(signal), tcp(signal)]);
    if (list.status === 'rejected')
        throw list.reason;
    const table = list.value;
    if (ports.status === 'fulfilled')
        attachListeners(table, ports.value);
    else
        warnings.push({
            source: 'TCP',
            reason: 'Não foi possível verificar os listeners.',
            action: 'Confira o acesso ao lsof e atualize.',
        });
    const pick = () => [...table.values()].filter((p) => p.pid !== process.pid && (p.kind !== 'other' || p.listeners.length));
    const rows = pick();
    if (rows.length) {
        const fields = (pids, types) => command('/usr/sbin/lsof', ['-nP', '-a', '-p', pids.join(','), '-d', types, '-Fpfn'], signal, 4200, true);
        const results = await Promise.allSettled([
            fields(rows.map((p) => p.pid), 'cwd'),
            ...(rows.some((p) => p.kind !== 'other')
                ? [
                    fields(rows.filter((p) => p.kind !== 'other').map((p) => p.pid), 'txt'),
                ]
                : []),
        ]);
        for (const result of results) {
            if (result.status === 'fulfilled')
                attachFiles(table, result.value);
            else
                warnings.push({
                    source: 'Processos',
                    reason: 'Leitura parcial de diretórios ou executáveis.',
                    action: 'Confira as permissões do macOS.',
                });
        }
    }
    // The process may have exited or changed identity between ps and lsof.
    const after = await ps(signal);
    const stable = pick().filter((p) => sameIdentity(p, after.get(p.pid)));
    for (const p of stable)
        p.children = after.get(p.pid).children;
    return { table: after, rows: stable };
}
const runtime = (p) => p.kind === 'node' || p.kind === 'python';
export function groupProcesses(rows, table) {
    const found = new Map(rows.map((p) => [p.pid, p]));
    const groups = new Map();
    for (const p of rows) {
        let root = p;
        if (runtime(p)) {
            let parent = table.get(p.ppid);
            const visited = new Set([p.pid]);
            while (parent && !visited.has(parent.pid)) {
                visited.add(parent.pid);
                const ancestor = found.get(parent.pid);
                if (ancestor && runtime(ancestor)) {
                    // A package runner can give its child a new process group through an intermediate shell.
                    if (ancestor.group !== root.group &&
                        (root.pid === root.group || ancestor.listeners.length || !root.cwd || ancestor.cwd !== root.cwd))
                        break;
                    root = ancestor;
                }
                else if (!/^(ba|z|k|da)?sh$|^env$|^lockf$/.test(parent.name))
                    break;
                parent = table.get(parent.ppid);
            }
        }
        const members = groups.get(root.pid) ?? [root];
        if (p.pid !== root.pid)
            members.push(p);
        groups.set(root.pid, members);
    }
    return [...groups.values()];
}

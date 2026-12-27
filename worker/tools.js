import { execFile } from 'node:child_process';
import { access, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, isAbsolute, join, relative } from 'node:path';
export const home = homedir();
export const user = userInfo();
const paths = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    join(home, '.orbstack/bin'),
];
export function environment() {
    return {
        PATH: paths.join(':'),
        HOME: home,
        USER: user.username,
        LOGNAME: user.username,
        LC_ALL: 'C',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
    };
}
export async function program(name) {
    if (!/^[a-z0-9._-]+$/i.test(name))
        return null;
    for (const dir of paths) {
        const file = join(dir, name);
        try {
            await access(file, constants.X_OK);
            if ((await stat(file)).isFile())
                return file;
        }
        catch { }
    }
    return null;
}
export function command(file, args, signal, timeout = 3500, acceptPartial = false) {
    return new Promise((resolve, reject) => {
        if (!isAbsolute(file))
            return reject(new Error('Executável inválido'));
        execFile(file, args, {
            env: environment(),
            cwd: '/',
            shell: false,
            timeout,
            signal,
            encoding: 'utf8',
            maxBuffer: 12 * 1024 * 1024,
        }, (error, stdout) => {
            if (error && !(acceptPartial && error.code === 1 && stdout.length > 0)) {
                // execFile errors include argv and stderr. Do not forward them into Orca.
                reject(Object.assign(new Error('Falha na leitura local com ' + basename(file)), {
                    code: signal?.aborted ? 'cancelled' : 'unavailable',
                }));
            }
            else
                resolve(stdout.trimEnd());
        });
    });
}
export const inside = (root, path) => {
    const part = relative(root, path);
    return isAbsolute(root) && isAbsolute(path) && part !== '..' && !part.startsWith('../') && !isAbsolute(part);
};
export async function physical(path) {
    if (!path || !isAbsolute(path))
        return undefined;
    try {
        const dir = await realpath(path);
        return (await stat(dir)).isDirectory() ? dir : undefined;
    }
    catch {
        return undefined;
    }
}
export async function checkout(path, signal) {
    if (!path || path === home || path === '/')
        return;
    try {
        const git = await program('git');
        if (!git)
            return;
        const output = await command(git, [
            '-C',
            path,
            'rev-parse',
            '--path-format=absolute',
            '--show-toplevel',
            '--git-common-dir',
            'HEAD',
            '--abbrev-ref',
            'HEAD',
        ], signal);
        const [root, common, head, branch, ...rest] = output.split('\n');
        if (rest.length ||
            !branch ||
            !/^[a-f0-9]{40,64}$/.test(head) ||
            !inside(root, path) ||
            !isAbsolute(common))
            return;
        return { root, common, head, branch };
    }
    catch {
        return;
    }
}
export async function parallel(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;
    const jobs = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            results[i] = await fn(items[i]);
        }
    });
    const outcomes = await Promise.allSettled(jobs);
    for (const result of outcomes)
        if (result.status === 'rejected')
            throw result.reason;
    return results;
}
export function gitCache(signal) {
    const cache = new Map();
    return (dir) => {
        if (!cache.has(dir))
            cache.set(dir, checkout(dir, signal));
        return cache.get(dir);
    };
}

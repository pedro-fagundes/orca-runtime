import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { home, physical, user } from "./tools.js";
export class DocaError extends Error {
    code;
    action;
    constructor(code, message, action = 'Revise a configuração local.') {
        super(message);
        this.code = code;
        this.action = action;
    }
}
export const fail = (code, message, action) => {
    throw new DocaError(code, message, action);
};
export function publicError(e) {
    if (e instanceof DocaError)
        return { code: e.code, message: e.message, action: e.action };
    return {
        code: 'unavailable',
        message: 'Operação local indisponível.',
        action: 'Confira permissões, ferramentas e estado do supervisor.',
    };
}
export const hash = (text) => createHash('sha256').update(text).digest('hex');
export const hostId = () => hash([hostname(), home, user.uid].join('\0')).slice(0, 20);
export const localRoot = () => join(home, 'Library', 'Application Support', 'Doca');
export const statePath = (...files) => join(localRoot(), ...files);
export const keyFor = (root) => hash(root).slice(0, 32);
export async function requireRoot(path) {
    const root = await physical(path);
    if (!root || root === home || root === '/')
        throw new DocaError('invalid_root', 'Selecione um checkout ou uma pasta de projeto existente.');
    return root;
}
export async function secureDir(dir = localRoot()) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory() || st.uid !== user.uid || (await realpath(dir)) !== dir)
        fail('unsafe_path', 'A pasta privada precisa pertencer ao usuário, sem links simbólicos.');
    if (st.mode & 0o077)
        await chmod(dir, 0o700);
    return dir;
}
export const exists = async (path) => {
    try {
        await lstat(path);
        return true;
    }
    catch (e) {
        if (e.code === 'ENOENT')
            return false;
        throw e;
    }
};
export async function textFile(file, max = 512 * 1024) {
    let h;
    try {
        const st = await lstat(file);
        if (!st.isFile() || st.size > max)
            throw new DocaError('invalid_file', 'Arquivo fora do limite de tamanho ou tipo.');
        h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const info = await h.stat();
        if (!info.isFile() || info.size > max || info.ino !== st.ino || info.dev !== st.dev)
            fail('conflict', 'O arquivo foi substituído durante a leitura.');
        return await h.readFile('utf8');
    }
    catch (e) {
        if (e.code === 'ENOENT')
            return undefined;
        throw e;
    }
    finally {
        await h?.close();
    }
}
export const revision = (file) => (file === undefined ? 'absent' : hash(file));
export const encode = (value) => JSON.stringify(value, null, 2) + '\n';
export async function checkVersion(path, expected) {
    const before = await textFile(path, 2 * 1024 * 1024);
    if (revision(before) !== expected)
        fail('conflict', 'Arquivo alterado por outra operação.', 'Reabra a prévia e compare as revisões.');
    return before;
}
// Darwin <sys/fcntl.h>. Node accepts numeric open flags but does not export O_EXLOCK.
// Keep the empty inode stable. Closing the descriptor (including after a crash) releases the lock.
const darwinExclusive = 0x00000020;
export async function privateLock(name) {
    if (process.platform !== 'darwin')
        throw new DocaError('unsupported', 'O supervisor requer macOS.');
    await secureDir();
    const path = join(await secureDir(statePath('locks')), name + '.lock');
    const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | darwinExclusive;
    let fd;
    try {
        fd = await open(path, flags, 0o600);
        const info = await fd.stat(), current = await lstat(path);
        if (!info.isFile() ||
            info.uid !== user.uid ||
            info.nlink !== 1 ||
            info.size !== 0 ||
            info.mode & 0o077 ||
            current.ino !== info.ino ||
            current.dev !== info.dev)
            throw new DocaError('unsafe_path', 'Bloqueio privado inválido. O arquivo foi preservado.');
        return fd;
    }
    catch (e) {
        await fd?.close();
        if (e instanceof DocaError)
            throw e;
        if (e.code === 'EAGAIN')
            throw new DocaError('conflict', 'Outra instância está usando o registro local.', 'Confira o estado do supervisor e tente novamente.');
        throw new DocaError('unsafe_path', 'Não foi possível proteger o registro local.', 'Confira as permissões da pasta do Doca.');
    }
}
export async function atomic(path, body, expected) {
    const dir = dirname(path);
    if ((await realpath(dir)) !== dir)
        fail('unsafe_path', 'Diretório redirecionado.');
    const lock = join(dir, '.' + basename(path) + '.doca.lock');
    const ledger = process.platform === 'darwin' && path === statePath('runs.json');
    let guard;
    try {
        guard = ledger ? await privateLock('ledger') : await open(lock, 'wx', 0o600);
    }
    catch (e) {
        if (e instanceof DocaError)
            throw e;
        throw new DocaError('conflict', 'Outra operação está alterando este arquivo.', 'Aguarde a gravação e reabra a prévia.');
    }
    const temp = join(dir, '.' + randomUUID() + '.tmp');
    try {
        const before = await checkVersion(path, expected);
        if (body === before)
            return false;
        if (body !== undefined) {
            const file = await open(temp, 'wx', 0o600);
            try {
                await file.writeFile(body);
                await file.sync();
            }
            finally {
                await file.close();
            }
        }
        await checkVersion(path, expected);
        if (body === undefined)
            await unlink(path);
        else
            await rename(temp, path);
        return true;
    }
    finally {
        await guard.close();
        await unlink(temp).catch(() => { });
        if (!ledger)
            await unlink(lock);
    }
}
export async function readJSON(path) {
    const text = await textFile(path, 2 * 1024 * 1024);
    if (text === undefined)
        return undefined;
    try {
        return JSON.parse(text);
    }
    catch {
        throw new DocaError('invalid_json', 'Arquivo local inválido. O conteúdo foi preservado.');
    }
}
export async function save(path, value) {
    await secureDir(dirname(path));
    const before = await textFile(path, 2 * 1024 * 1024);
    return atomic(path, encode(value), revision(before));
}

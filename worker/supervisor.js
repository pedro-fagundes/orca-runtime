import { createServer, createConnection } from 'node:net';
import { lstat, unlink, chmod, open } from 'node:fs/promises';
import { Engine } from "./engine.js";
import { AccessCache } from "./access.js";
import { version } from "./model.js";
import { DocaError, exists, publicError, secureDir, statePath } from "./storage.js";
import { socketPath } from "./client.js";
import { user } from "./tools.js";
async function main() {
    process.umask(0o077);
    await secureDir();
    const path = socketPath();
    const lock = statePath('.starting');
    let handle;
    try {
        handle = await open(lock, 'wx', 0o600);
    }
    catch {
        const meta = await lstat(lock);
        if (meta.uid === user.uid && meta.isFile() && Date.now() - meta.mtimeMs > 30000)
            await unlink(lock);
        return;
    }
    const cache = new AccessCache();
    const engine = new Engine(cache, process.argv[2] === '--foreground');
    let pending = 0, lastUse = Date.now(), closing = false;
    const persistent = process.argv[2] === '--foreground';
    const server = createServer((socket) => {
        socket.on('error', () => socket.destroy());
        socket.setEncoding('utf8');
        socket.setTimeout(65000, () => socket.destroy());
        let raw = '', sent = false;
        const send = (value) => {
            if (!socket.destroyed)
                socket.end(JSON.stringify(value) + '\n');
        };
        socket.on('data', (chunk) => {
            if (sent || closing)
                return;
            raw += chunk;
            if (raw.length > 24000) {
                socket.destroy();
                return;
            }
            if (!raw.includes('\n'))
                return;
            sent = true;
            pending++;
            void (async () => {
                try {
                    const input = JSON.parse(raw);
                    if (input.version !== version)
                        throw new DocaError('version', 'Outro supervisor está ativo.', 'Use a mesma versão do painel e da CLI. Encerre as execuções antes de atualizar.');
                    let result;
                    if (input.control?.op === 'grant') {
                        await cache.provision(input.control.grant);
                        result = {};
                    }
                    else if (input.control?.op === 'withdraw') {
                        cache.remove(input.control.version);
                        await engine.tick();
                        result = {};
                    }
                    else
                        result = await engine.execute(input.control);
                    if (!['status', 'list', 'get'].includes(input.control.op))
                        lastUse = Date.now();
                    send({ ok: true, result });
                }
                catch (e) {
                    send({ ok: false, error: publicError(e) });
                }
                finally {
                    pending--;
                }
            })();
        });
    });
    try {
        if (await exists(path)) {
            const meta = await lstat(path);
            if (meta.uid !== user.uid || !meta.isSocket())
                return;
            const live = await new Promise((resolve) => {
                const probe = createConnection(path);
                probe.on('connect', () => {
                    probe.destroy();
                    resolve(true);
                });
                probe.once('error', (e) => resolve(e.code !== 'ECONNREFUSED'));
            });
            if (live)
                return;
            if ((await lstat(path)).ino !== meta.ino)
                return;
            await unlink(path);
        }
        await engine.recover();
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(path, resolve);
        });
        await chmod(path, 0o600);
    }
    finally {
        await handle.close();
        await unlink(lock);
    }
    async function stop() {
        if (closing)
            return;
        closing = true;
        clearInterval(timer);
        server.close();
        try {
            await engine.shutdown();
        }
        finally {
            process.exit(0);
        }
    }
    const timer = setInterval(() => {
        cache.sweep();
        if (!persistent &&
            !pending &&
            cache.versions().length === 0 &&
            !engine.busy() &&
            Date.now() - lastUse > 20000)
            void stop();
        else
            void engine.tick();
    }, 400);
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
}
main().catch(() => {
    process.exitCode = 1;
});

// Every managed service has a fresh process group. Its leader remains alive while the group stops.
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { managedGroup } from "./processes.js";
import { environment } from "./tools.js";
let started = false, closing = false;
async function close() {
    if (closing)
        return;
    closing = true;
    const pid = process.pid;
    const members = async () => [...(await managedGroup(pid)).values()].filter((p) => p.group === pid && p.pid !== pid && p.name !== 'ps');
    try {
        const self = (await managedGroup(pid)).get(pid);
        if (self?.group !== pid || !started)
            return process.exit(0);
        process.kill(-pid, 'SIGTERM');
        for (let i = 0; i < 15; i++) {
            await wait(100);
            if (!(await members()).length)
                return process.exit(0);
        }
        // This code runs inside the still-live group leader. It never targets a stored PID.
        if ((await managedGroup(pid)).get(pid)?.group === pid)
            process.kill(-pid, 'SIGKILL');
    }
    catch {
        process.exitCode = 1;
    }
    process.exit(1);
}
function send(value) {
    if (process.connected)
        process.send?.(value, () => { });
}
if (process.send) {
    process.once('disconnect', () => void close());
    process.on('SIGTERM', () => void close());
    process.on('SIGINT', () => void close());
    process.on('message', async (input) => {
        if (input.op === 'stop')
            return void close();
        if (started || closing || input.op !== 'start')
            return;
        const self = (await managedGroup(process.pid)).get(process.pid);
        if (!self || self.group !== process.pid || closing || started)
            return void close();
        started = true;
        const deadline = input.deadline;
        if (deadline !== undefined) {
            if (!Number.isSafeInteger(deadline) || Date.now() >= deadline)
                return void close();
            const check = () => {
                if (Date.now() >= deadline)
                    void close();
            };
            setInterval(check, 180).unref();
        }
        const v = input.invocation;
        const child = spawn(v.file, v.args, {
            cwd: v.cwd,
            env: { ...environment(), ...v.env },
            shell: false,
            stdio: ['ignore', 'inherit', 'inherit'],
        });
        child.once('error', () => {
            send({ type: 'error' });
            void close();
        });
        child.once('spawn', () => send({ type: 'spawn', pid: child.pid }));
        child.once('exit', (code, signal) => {
            send({ type: 'exit', code, signal });
            void close();
        });
    });
}

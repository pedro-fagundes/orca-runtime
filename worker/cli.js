#!/usr/bin/env node
import { realpath } from 'node:fs/promises';
import { operate, identity, operations } from "./operations.js";
import { supervisorCommand } from "./login.js";
import { version } from "./model.js";
import { DocaError, publicError } from "./storage.js";
async function stdin() {
    let data = '';
    process.stdin.setEncoding('utf8');
    for await (const part of process.stdin) {
        data += part;
        if (data.length > 131072)
            throw new DocaError('too_large', 'Entrada JSON muito grande.');
    }
    try {
        return JSON.parse(data);
    }
    catch {
        throw new DocaError('invalid_json', 'Envie uma configuração JSON válida pela entrada padrão.');
    }
}
async function main() {
    const [name, ...args] = process.argv.slice(2);
    const root = await realpath(process.cwd());
    const info = await identity(root);
    if (name === 'supervisor')
        return { ...info, op: name, result: await supervisorCommand(args) };
    if (!name || name === '--help' || name === 'help')
        return {
            ...info,
            operations,
            supervisor: ['status', 'install', 'remove'],
            options: [
                '--recipe',
                '--request',
                '--run',
                '--owner',
                '--port',
                '--confirm',
                '--expected',
                '--previous',
                '--source',
                '--branch',
                '--stdin',
                '--project-file',
                '--preview',
            ],
        };
    const opt = {};
    const keys = {
        recipe: 'recipe',
        request: 'request',
        run: 'runId',
        owner: 'owner',
        confirm: 'confirm',
        expected: 'expected',
        previous: 'previous',
        source: 'source',
        branch: 'branch',
    };
    let input = false, preview = false;
    for (let i = 0; i < args.length; i++) {
        const key = args[i];
        if (key === '--stdin') {
            input = true;
            continue;
        }
        if (key === '--preview') {
            preview = true;
            continue;
        }
        if (key === '--project-file') {
            opt.projectFile = true;
            continue;
        }
        const value = args[++i];
        if (!value || value.startsWith('--') || !key.startsWith('--'))
            throw new DocaError('invalid_params', 'Opção local incompleta.');
        if (key === '--port') {
            opt.port = Number(value);
            continue;
        }
        const field = key.slice(2);
        if (!Object.hasOwn(keys, field))
            throw new DocaError('invalid_params', 'Opção desconhecida.');
        opt[keys[field]] = value;
    }
    if (preview) {
        delete opt.confirm;
        if (['rollback', 'stop'].includes(name))
            throw new DocaError('invalid_params', 'Para inspecionar, use get ou config.');
    }
    const op = preview && name === 'register' ? 'detect' : name;
    const result = await operate(root, 'agent', op, opt, input ? await stdin() : undefined);
    return { ...info, op, result };
}
process.umask(0o077);
main()
    .then((output) => console.log(JSON.stringify({ ok: true, version, ...output })))
    .catch((error) => {
    console.log(JSON.stringify({ ok: false, version, contract: 1, error: publicError(error) }));
    process.exitCode = 1;
});

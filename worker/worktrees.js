import { join } from 'node:path';
import { checkout, command, program, physical } from "./tools.js";
import { DocaError, secureDir, exists, keyFor, statePath, hash, encode } from "./storage.js";
export async function branches(root) {
    const git = await program('git');
    const current = await checkout(root);
    if (!git || !current || current.root !== root)
        throw new DocaError('not_checkout', 'Selecione a raiz de um checkout Git.');
    const result = await command(git, [
        '-C',
        root,
        'for-each-ref',
        '--format=%(refname:short)%09%(objectname)',
        'refs/heads',
    ]);
    return result
        .split('\n')
        .slice(0, 500)
        .filter(Boolean)
        .map((row) => {
        const [branch, head] = row.split('\t');
        return { branch, head };
    });
}
export async function worktree(root, source, branch, confirm) {
    const list = await branches(root);
    const from = list.find((r) => r.branch === source);
    const git = await program('git');
    if (!git ||
        !from ||
        !/^[a-z0-9][a-z0-9._/-]{0,74}$/i.test(branch) ||
        branch.includes('..') ||
        list.some((r) => r.branch === branch))
        throw new DocaError('invalid_branch', 'Escolha uma origem existente e uma branch nova válida.');
    await command(git, ['check-ref-format', '--branch', branch]);
    const dest = statePath('worktrees', keyFor(root));
    const path = join(dest, branch.replaceAll('/', '-') + '-' + hash(branch).slice(0, 6));
    const proof = hash(encode({ root, from, path, branch }));
    if (await exists(path))
        throw new DocaError('conflict', 'Destino ocupado. Escolha outra branch.');
    if (!confirm)
        return { path, from, branch, confirm: proof };
    if (confirm !== proof)
        throw new DocaError('conflict', 'A origem mudou desde a prévia.');
    await secureDir(dest);
    await command(git, [
        '-c',
        'core.hooksPath=/dev/null',
        '-C',
        root,
        'worktree',
        'add',
        '--no-track',
        '-b',
        branch,
        path,
        from.head,
    ], undefined, 30000);
    const result = await checkout(path);
    if (result?.head !== from.head || result?.branch !== branch || (await physical(path)) !== path)
        throw new DocaError('conflict', 'O novo worktree requer inspeção.');
    return { path, from, branch, created: true };
}

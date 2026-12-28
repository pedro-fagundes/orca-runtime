// JSON shared by the isolated HTML frame and the worker. No machine-specific defaults.
export const version = '0.4.0';
export function visible(row, scope, context) {
    if (scope === 'host')
        return true;
    if (scope === 'unlinked')
        return !row.workspaceId && !row.projectId;
    if (!context?.local || context.home || !context.exists)
        return false;
    return scope === 'project' && context.projectId
        ? row.projectId === context.projectId
        : row.workspaceId === context.id;
}
export const operationPattern = /^[a-zA-Z0-9_-]{8,90}$/;
export function validRequest(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const v = value;
    return (Object.keys(v).every((k) => ['op', 'refresh', 'epoch', 'revision'].includes(k)) &&
        typeof v.op === 'string' &&
        operationPattern.test(v.op) &&
        typeof v.refresh === 'boolean' &&
        (v.epoch === undefined || (typeof v.epoch === 'string' && operationPattern.test(v.epoch))) &&
        (v.revision === undefined || (Number.isSafeInteger(v.revision) && v.revision >= 0)));
}
export function assertSnapshot(v) {
    const data = v;
    if (!data ||
        data.version !== version ||
        !operationPattern.test(data.epoch) ||
        !Number.isInteger(data.revision) ||
        !Number.isSafeInteger(data.at) ||
        !Array.isArray(data.warnings) ||
        !Array.isArray(data.workspaces) ||
        !data.workspaces.every((w) => typeof w?.id === 'string' && typeof w.path === 'string' && typeof w.local === 'boolean') ||
        !Array.isArray(data.groups) ||
        !data.groups.every((g) => typeof g?.id === 'string' &&
            Array.isArray(g.processes) &&
            g.processes.length &&
            g.processes.every((p) => Number.isSafeInteger(p?.pid) && p.pid > 0 && Array.isArray(p.listeners))) ||
        !Array.isArray(data.docker?.containers) ||
        !data.docker.containers.every((c) => typeof c?.id === 'string' && Array.isArray(c.bindings)))
        throw Object.assign(new Error('Resposta incompatível. Recarregue o Doca.'), { code: 'incompatible' });
}

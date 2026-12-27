export const live = (s) => ['starting', 'ready', 'unhealthy', 'stopping'].includes(s);
export function canControl(r, root, origin, owner) {
    return r.root === root && (origin === 'panel' || (r.origin === 'agent' && r.owner === owner));
}

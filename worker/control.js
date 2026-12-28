export const live = (s) => ['starting', 'ready', 'unhealthy', 'stopping'].includes(s);
export function canControl(r, root, origin, owner) {
    return r.root === root && (origin === 'panel' || (r.origin === 'agent' && r.owner === owner));
}
export function impact(runs, version) {
    const active = runs.filter((r) => live(r.status));
    const direct = new Set(active.filter((r) => r.profiles.some((b) => b.version === version)).map((r) => r.id));
    const affected = new Set(direct);
    for (let i = 0; i < active.length; i++) {
        const before = affected.size;
        for (const r of active)
            if (r.dependencies.some((id) => affected.has(id)))
                affected.add(r.id);
        if (affected.size === before)
            break;
    }
    return active
        .filter((r) => affected.has(r.id))
        .map((r) => ({ id: r.id, recipe: r.recipe, direct: direct.has(r.id) }));
}

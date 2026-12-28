import { command, program, physical } from "./tools.js";
export async function localDocker(signal) {
    const executable = await program('docker');
    if (!executable)
        throw new Error('CLI Docker ausente.');
    const call = (args) => command(executable, args, signal, 4500);
    const context = await call(['context', 'show']);
    if (!/^[a-z0-9][\w.-]{0,127}$/i.test(context))
        throw new Error('Contexto inválido.');
    const endpoint = await call(['context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}']);
    if (!endpoint.startsWith('unix:///'))
        throw new Error('Contexto não local.');
    const engine = endpoint.includes('/.orbstack/') ? 'OrbStack' : 'Docker';
    // Pin the verified socket, never fall through to the environment's default host.
    return { context, engine, endpoint, exec: (args) => call(['--host', endpoint, ...args]) };
}
export function bindings(value) {
    return Object.entries(value ?? {}).map(([internal, exposed]) => ({
        internal,
        published: (exposed ?? []).map((v) => (v.HostIp.includes(':') ? '[' + v.HostIp + ']' : v.HostIp) + ':' + v.HostPort),
    }));
}
export async function readDocker(warnings, signal) {
    const state = { context: null, engine: 'Docker', available: false, containers: [] };
    try {
        const client = await localDocker(signal);
        state.context = client.context;
        state.engine = client.engine;
        const template = [
            ...['ID', 'Names', 'Image', 'State', 'Ports', 'Networks'].map((k) => '{{json .' + k + '}}'),
            ...['project', 'service', 'project.working_dir', 'depends_on'].map((k) => '{{json (.Label "com.docker.compose.' + k + '")}}'),
        ].join('\t');
        const raw = await client.exec(['ps', '--all', '--no-trunc', '--format', template]);
        for (const line of raw.split('\n').filter(Boolean)) {
            const fields = line.split('\t').map((f) => JSON.parse(f));
            const [id, name, image, status, ports, networks, project, service, dir, dependencies] = fields;
            if (!/^[a-f0-9]{64}$/.test(id) || fields.length !== 10)
                throw new Error('Formato Docker inválido.');
            const cwd = dir ? await physical(dir) : undefined;
            state.containers.push({
                id,
                name,
                image,
                state: status,
                project,
                service,
                cwd,
                ports,
                networks: networks.split(',').filter(Boolean),
                volumes: [],
                depends: dependencies
                    .split(',')
                    .filter(Boolean)
                    .map((v) => v.split(':')[0]),
                health: null,
                bindings: [],
                certainty: 'desconhecida',
                reason: 'Sem pasta Compose confirmada.',
            });
        }
        state.available = true;
        const active = state.containers.filter((c) => c.state === 'running');
        if (active.length) {
            const tpl = '{{.Id}}\t{{with index .State "Health"}}{{.Status}}{{else}}-{{end}}\t{{json .NetworkSettings.Ports}}\t{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}},{{end}}{{end}}';
            const stats = await client.exec([
                'inspect',
                '--type',
                'container',
                '--format',
                tpl,
                ...active.map((c) => c.id),
            ]);
            for (const line of stats.split('\n')) {
                const [id, health, ports, volumes] = line.split('\t');
                const c = active.find((row) => row.id === id);
                if (!c)
                    continue;
                c.health = health === '-' ? null : health;
                c.bindings = bindings(JSON.parse(ports));
                c.volumes = volumes?.split(',').filter(Boolean) ?? [];
            }
        }
    }
    catch {
        warnings.push({
            source: state.engine,
            reason: state.available
                ? 'Inspeção parcial de portas, volumes ou saúde.'
                : 'Contexto Docker local indisponível.',
            action: 'Confirme o contexto Unix e se o engine está ativo. Tente outra vez.',
        });
    }
    return state;
}

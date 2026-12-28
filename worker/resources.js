import { join, dirname } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { home } from "./tools.js";
import { localDocker, readDocker } from "./docker.js";
import { hash, encode, DocaError, exists } from "./storage.js";
import { scopedFile } from "./config.js";
import { parseCompose } from "./dependencies.js";
import { randomUUID } from 'node:crypto';
import { secureDir, statePath } from "./storage.js";
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { listeners, owners, destination, localPort } from "./network.js";
import { launch, stopManaged } from "./lifecycle.js";
import { containerTime, checkNetwork } from "./recovery.js";
import { hostId } from "./storage.js";
const key = (root, detail) => hash(encode([root, detail])).slice(0, 24);
const readyContainer = async (c, id) => {
    const state = await c.exec([
        'inspect',
        '--type',
        'container',
        '--format',
        '{{.State.Running}} {{with index .State "Health"}}{{.Status}}{{else}}none{{end}}',
        id,
    ]);
    return state === 'true healthy' || state === 'true none';
};
export async function owned(c, id, project, mark) {
    if (!mark || !/^[a-f0-9]{64}$/.test(id) || !/^doca-[a-f0-9]{14}$/.test(project))
        return false;
    return ((await c.exec([
        'inspect',
        '--type',
        'container',
        '--format',
        '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "dev.doca.run"}}',
        id,
    ])) ===
        project + ' ' + mark);
}
async function releaseExclusive(res) {
    if (!res.info.exclusive)
        return;
    if (res.guard)
        await stopManaged(res.guard, res.info.port);
    if (res.client && res.project) {
        const c = res.client, id = res.info.container;
        if (id && !res.containerRemoved) {
            if (!(await owned(c, id, res.project, res.mark)) ||
                (res.started && (await containerTime(c, id)) !== res.started))
                throw new DocaError('identity', 'Não foi possível confirmar o container criado.');
            await c.exec(['stop', '--timeout', '2', id]);
            if (!(await owned(c, id, res.project, res.mark)))
                throw new DocaError('identity', 'Confirmação de autoria perdida. O container foi preservado.');
            await c.exec(['rm', id]);
            // Retain the initial identity in the receipt until the network is reconciled as well.
            res.containerRemoved = true;
        }
        if (res.network) {
            const users = await checkNetwork(c, res.network, res.project);
            if (users === 0)
                await c.exec(['network', 'rm', res.network]);
        }
    }
}
const execError = () => new DocaError('compose_failed', 'O serviço Compose não iniciou com os recursos locais.', 'Verifique o arquivo, as portas e a imagem disponível. Não há build ou download automático.');
async function acquireCompose(root, r, id) {
    const file = await scopedFile(root, r.file);
    const c = await localDocker().catch(() => {
        throw new DocaError('docker_offline', 'Contexto Docker local indisponível.');
    });
    const project = 'doca-' + key(root, r.file).slice(0, 14);
    const docker = await readDocker([]);
    if (!docker.available || docker.context !== c.context)
        throw new DocaError('docker_offline', 'O contexto mudou ou ficou indisponível.');
    const info = {
        id,
        type: 'compose',
        title: r.service,
        port: r.published,
        exclusive: false,
        consumers: [],
        transport: false,
        destination: null,
        context: c.context,
    };
    const observed = docker.containers.filter((v) => v.service === r.service &&
        v.cwd === dirname(file) &&
        v.state === 'running' &&
        v.bindings.some((p) => p.internal === r.internal + '/tcp' && p.published.some((h) => h.endsWith(':' + r.published))));
    if (observed.length === 1) {
        info.container = observed[0].id;
        info.transport = await readyContainer(c, info.container);
        if (!info.transport)
            throw new DocaError('unhealthy', 'O serviço externo não confirmou saúde.');
        return { info, client: c };
    }
    if (observed.length > 1 || docker.containers.some((v) => v.project === project && v.service === r.service))
        throw new DocaError('conflict', 'Existe um recurso sem propriedade confirmada. Nada foi alterado.');
    const parsed = parseCompose(await readFile(file, 'utf8'));
    const def = parsed.services?.[r.service];
    if (!def ||
        !def.image ||
        parsed.include ||
        parsed.secrets ||
        parsed.configs ||
        parsed.networks ||
        Object.keys(def).some((k) => ![
            'image',
            'command',
            'ports',
            'volumes',
            'healthcheck',
            'environment',
            'depends_on',
            'tmpfs',
            'restart',
            'init',
            'working_dir',
            'user',
            'read_only',
        ].includes(k)) ||
        (def.restart && def.restart !== 'no') ||
        (def.volumes &&
            (!Array.isArray(def.volumes) ||
                def.volumes.some((v) => typeof v !== 'string' || !/^[a-z0-9_-]+:\/[^:]+(:ro)?$/i.test(v)))))
        throw new DocaError('unsupported_stack', 'A definição exige revisão externa. Use uma imagem local, rede padrão e volumes nomeados.');
    const mark = randomUUID();
    await secureDir(statePath('compose'));
    const override = statePath('compose', mark + '.json');
    const probe = await localPort(r.published);
    const args = [
        'compose',
        '--env-file',
        '/dev/null',
        '--project-name',
        project,
        '--file',
        file,
        '--file',
        override,
    ];
    const network = async () => c.exec([
        'network',
        'ls',
        '--no-trunc',
        '--filter',
        'label=com.docker.compose.project=' + project,
        '--format',
        '{{.ID}}',
    ]);
    const res = { info, client: c, project, mark };
    let priorNetwork = '';
    try {
        priorNetwork = await network();
    }
    finally {
        await probe.release();
    }
    try {
        await writeFile(override, JSON.stringify({ services: { [r.service]: { labels: { 'dev.doca.run': mark } } } }), { mode: 0o600, flag: 'wx' });
        const query = () => c.exec([
            'ps',
            '--no-trunc',
            '--all',
            '--filter',
            'label=com.docker.compose.project=' + project,
            '--filter',
            'label=com.docker.compose.service=' + r.service,
            '--format',
            '{{.ID}}',
        ]);
        if (await query())
            throw new DocaError('conflict', 'Outro container apareceu antes da partida.');
        // Create with a unique ownership label before starting. Nothing pre-existing is started or recreated.
        let failed = false;
        try {
            await c.exec([
                ...args,
                'up',
                '--no-start',
                '--no-build',
                '--pull',
                'never',
                '--no-recreate',
                '--no-deps',
                r.service,
            ]);
        }
        catch {
            failed = true;
        }
        const created = await query();
        const net = await network();
        if (!priorNetwork && /^[a-f0-9]{64}$/.test(net)) {
            res.network = net;
            info.exclusive = true;
        }
        if (!created || !(await owned(c, created, project, mark)))
            throw execError();
        info.container = created;
        info.exclusive = true;
        if (failed)
            throw execError();
        await c.exec(['start', created]);
        for (let i = 0; i < 35; i++) {
            if (await readyContainer(c, created)) {
                const bound = await c.exec(['port', created, r.internal + '/tcp']);
                if (bound.split('\n').some((s) => s.endsWith(':' + r.published))) {
                    info.transport = true;
                    res.started = await containerTime(c, created);
                    return res;
                }
            }
            await pause(320);
        }
        throw execError();
    }
    catch (e) {
        await releaseExclusive(res);
        throw e instanceof DocaError ? e : execError();
    }
    finally {
        await unlink(override).catch(() => { });
    }
}
async function acquireDatabase(root, db, id, deadline) {
    const t = db.tunnel;
    const info = {
        id,
        type: t ? 'ssh' : 'database',
        title: db.id,
        port: db.port,
        exclusive: !!t,
        consumers: [],
        transport: false,
        destination: false,
    };
    const lease = { info, db };
    try {
        if (t) {
            if (!t.identity || !t.knownHosts)
                throw new DocaError('ssh_config', 'Informe referências de identidade e de hosts conhecidos.');
            const identity = join(home, '.ssh', t.identity), known = join(home, '.ssh', t.knownHosts);
            if (!(await exists(identity)) || !(await exists(known)))
                throw new DocaError('ssh_config', 'Arquivos SSH referenciados indisponíveis.');
            const probe = await localPort(t.localPort);
            await probe.release();
            const args = [
                '-F',
                '/dev/null',
                '-N',
                '-T',
                '-o',
                'ExitOnForwardFailure=yes',
                '-o',
                'BatchMode=yes',
                '-o',
                'IdentitiesOnly=yes',
                '-o',
                'StrictHostKeyChecking=yes',
                '-o',
                'UserKnownHostsFile=' + known,
                '-o',
                'GlobalKnownHostsFile=/dev/null',
                '-o',
                'UpdateHostKeys=no',
                '-o',
                'ConnectTimeout=6',
                '-o',
                'ServerAliveInterval=10',
                '-o',
                'ServerAliveCountMax=2',
                '-i',
                identity,
                '-p',
                String(t.port),
                '-L',
                '127.0.0.1:' + t.localPort + ':' + t.target + ':' + t.targetPort,
                t.user + '@' + t.host,
            ];
            const guard = (lease.guard = await launch({ file: '/usr/bin/ssh', args, env: {}, cwd: root }, () => { }, [], deadline));
            info.identity = guard.identity;
            for (let i = 0; i < 30; i++) {
                if (!guard.alive)
                    break;
                if (owners(await listeners(), db.port).some((p) => p.pid === guard.main)) {
                    info.transport = true;
                    break;
                }
                await pause(200);
            }
            if (!info.transport)
                throw new DocaError('tunnel_failed', 'O encaminhamento SSH não abriu.', 'Confirme o host, a chave e a porta local.');
        }
        else
            info.transport = await destination(db.port, 'tcp');
        info.destination = info.transport && (await destination(db.port, db.protocol));
        if (!info.destination)
            throw new DocaError('database_unavailable', info.transport ? 'Transporte ativo, destino não confirmado.' : 'Porta do banco local indisponível.');
        return lease;
    }
    catch (e) {
        await releaseExclusive(lease);
        throw e;
    }
}
export class Resources {
    leases = new Map();
    receipts(runs) {
        const out = [];
        for (const l of this.leases.values()) {
            const r = runs.find((r) => r.id === l.info.consumers[0]);
            if (!r || !l.info.exclusive || !l.client || !l.project || !l.mark || !l.info.container || !l.started)
                continue;
            out.push({
                host: hostId(),
                root: r.root,
                runId: r.id,
                origin: r.origin,
                owner: r.owner,
                consumers: [...l.info.consumers],
                project: l.project,
                mark: l.mark,
                context: l.client.context,
                endpoint: hash(l.client.endpoint),
                container: l.info.container,
                network: l.network,
                started: l.started,
                service: l.info.title,
                port: l.info.port,
            });
        }
        return out;
    }
    view() {
        return [...this.leases.values()].map((l) => l.info);
    }
    async attach(run, id, create) {
        const existing = this.leases.get(id);
        const res = existing ?? (await create());
        if (existing && res.releaseFailed)
            throw new DocaError('recovery_required', 'Uma liberação anterior está pendente. Confira o histórico antes de reutilizar.');
        if (existing && (!res.info.transport || res.info.destination === false))
            throw new DocaError('unhealthy', 'Dependência compartilhada sem saúde confirmada.');
        if (!res.info.consumers.includes(run.id))
            res.info.consumers.push(run.id);
        this.leases.set(id, res);
        run.resourceIds.push(id);
    }
    async acquire(run, step, checkpoint) {
        for (const r of step.resources) {
            const id = key(run.root, ['compose', r]);
            await this.attach(run, id, () => acquireCompose(run.root, r, id));
            await checkpoint?.();
        }
        if (step.database) {
            const db = step.database;
            const id = key(run.root, ['database', db, step.profiles.filter((v) => v.scope === 'database')]);
            await this.attach(run, id, () => acquireDatabase(run.root, db, id, step.profiles.find((b) => b.scope === 'database')?.until));
        }
    }
    async release(run) {
        const problems = [];
        for (const id of [...run.resourceIds].reverse()) {
            const r = this.leases.get(id);
            if (!r || !r.info.consumers.includes(run.id))
                continue;
            r.info.consumers = r.info.consumers.filter((c) => c !== run.id);
            if (!r.info.consumers.length) {
                try {
                    if (r.project && r.network) {
                        const same = [...this.leases.values()].find((v) => v !== r && v.project === r.project && v.info.exclusive && v.info.consumers.length);
                        if (same && !same.network) {
                            same.network = r.network;
                            r.network = undefined;
                        }
                    }
                    await releaseExclusive(r);
                    this.leases.delete(id);
                }
                catch {
                    // Keep the owner and receipt across a failed release or supervisor restart.
                    r.info.consumers.push(run.id);
                    r.releaseFailed = true;
                    r.info.transport = false;
                    r.info.cause = 'Liberação incompleta. Confira a identidade do recurso.';
                    problems.push(id);
                }
            }
        }
        if (problems.length)
            throw new DocaError('release_failed', 'Não foi possível confirmar a liberação de todos os recursos.');
    }
    async health() {
        for (const lease of this.leases.values()) {
            const i = lease.info;
            if (lease.releaseFailed)
                continue;
            try {
                if (lease.client && i.container) {
                    i.transport = await readyContainer(lease.client, i.container);
                    if (i.exclusive &&
                        lease.started &&
                        (await containerTime(lease.client, i.container)) !== lease.started) {
                        i.transport = false;
                        i.cause = 'Container reiniciado fora do Doca. Confira o estado antes de retomar.';
                    }
                }
                if (lease.db) {
                    i.transport = lease.guard
                        ? lease.guard.alive && owners(await listeners(), i.port).some((p) => p.pid === lease.guard?.main)
                        : await destination(i.port, 'tcp');
                    i.destination = i.transport && (await destination(i.port, lease.db.protocol));
                }
            }
            catch {
                i.transport = false;
                i.destination = false;
            }
        }
    }
    healthy(run) {
        return run.resourceIds.every((id) => {
            const r = this.leases.get(id);
            return r?.info.transport && r.info.destination !== false;
        });
    }
}

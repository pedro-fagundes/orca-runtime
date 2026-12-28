import { randomUUID } from 'node:crypto';
import { live, canControl } from "./control.js";
import { version } from "./model.js";
import { DocaError, fail, keyFor, publicError, statePath, save, readJSON, requireRoot } from "./storage.js";
import { trusted } from "./config.js";
import { plan, executable, invocation, noAccess } from "./planner.js";
import { localPort, listeners, owners } from "./network.js";
import { launch, readiness, stopManaged, waitReady } from "./lifecycle.js";
import { Resources, owned } from "./resources.js";
import { reconcile, pending } from "./recovery.js";
import { operationPattern } from "./model.js";
import { fields, idPattern, validPort } from "./schema.js";
const strict = {
    check: noAccess,
    materialize: async () => ({}),
    expired: (b) => !!b.until && b.until <= Date.now(),
};
export const ledger = () => statePath('runs.json');
const operationKey = (v) => JSON.stringify([v.root, v.owner, v.origin, v.request]);
export function validateControl(n) {
    const v = n;
    const valid = fields(v, 'op root origin owner request recipe runId confirm port') &&
        ['status', 'list', 'plan', 'start', 'get', 'stop', 'restart', 'logs', 'recover'].includes(v.op) &&
        typeof v.root === 'string' &&
        v.root.startsWith('/') &&
        v.root.length < 2048 &&
        ['agent', 'panel'].includes(v.origin) &&
        typeof v.owner === 'string' &&
        idPattern.test(v.owner) &&
        typeof v.request === 'string' &&
        operationPattern.test(v.request) &&
        (v.recipe === undefined || (typeof v.recipe === 'string' && idPattern.test(v.recipe))) &&
        (v.port === undefined || validPort(v.port)) &&
        (v.runId === undefined || (typeof v.runId === 'string' && operationPattern.test(v.runId))) &&
        (v.confirm === undefined || (typeof v.confirm === 'string' && operationPattern.test(v.confirm)));
    if (!valid)
        throw new DocaError('invalid_params', 'Operação inválida. Nenhum comando livre é aceito.');
    return v;
}
export class Engine {
    access;
    persistent;
    runs = [];
    receipts = [];
    resources = new Resources();
    plans = new Map();
    handles = new Map();
    logs = new Map();
    lastCheck = Date.now();
    queue = Promise.resolve();
    issue;
    tickIssue;
    tickRunning = false;
    constructor(access = strict, persistent = false) {
        this.access = access;
        this.persistent = persistent;
    }
    serial(fn) {
        const work = this.queue.then(fn, fn);
        this.queue = work.catch(() => { });
        return work;
    }
    async persist() {
        const old = this.runs.filter((r) => !live(r.status) && !this.handles.has(r.id)).slice(-80);
        const pendingRuns = new Set(this.receipts.flatMap((r) => r.consumers));
        this.runs = this.runs.filter((r) => live(r.status) || this.handles.has(r.id) || old.includes(r) || pendingRuns.has(r.id));
        for (const id of this.logs.keys())
            if (!this.runs.some((r) => r.id === id))
                this.logs.delete(id);
        const { unlocked: _, ...state } = this.view();
        await save(ledger(), { ...state, receipts: [...this.receipts, ...this.resources.receipts(this.runs)] });
    }
    async recover() {
        const prior = await readJSON(ledger());
        if (!prior)
            return;
        // After a crash the old IPC handles no longer exist. Never gain control by PID.
        this.runs = prior.runs;
        this.receipts = prior.receipts ?? [];
        for (const r of this.runs)
            if (live(r.status)) {
                const expired = r.deadline !== undefined && r.deadline <= Date.now();
                r.status = expired ? 'expired' : 'interrupted';
                r.ended = Date.now();
                r.reason = expired
                    ? 'Prazo vencido durante a desconexão do supervisor. Confira a saída do grupo.'
                    : 'Conexão com o supervisor anterior perdida. Confira a saída do grupo antes de retomar.';
                r.listener = undefined;
            }
        if (prior.resources?.some((r) => r.exclusive && r.type === 'compose' && !this.receipts.some((c) => c.container === r.container)))
            this.issue = 'Verifique os recursos do supervisor anterior. Nenhum recurso foi assumido.';
        await this.persist();
    }
    log(id, line) {
        const list = this.logs.get(id) ?? [];
        list.push(line);
        if (list.length > 160)
            list.splice(0, list.length - 160);
        this.logs.set(id, list);
    }
    event(run, text) {
        this.log(run.id, { at: Date.now(), source: 'supervisor', text });
    }
    view() {
        return {
            online: true,
            recovery: this.receipts.map(pending),
            persistent: this.persistent,
            unlocked: this.access.versions?.(),
            supervisor: process.pid,
            runs: this.runs,
            resources: this.resources.view(),
            lastCheck: this.lastCheck,
            version,
            issue: this.issue ??
                this.tickIssue ??
                (this.receipts.length ? 'Há recursos Compose pendentes de reconciliação no histórico.' : undefined),
        };
    }
    busy() {
        return (this.handles.size > 0 ||
            this.resources.view().length > 0 ||
            [...this.plans.values()].some((p) => p.expires > Date.now()));
    }
    check(bindings) {
        if (bindings.some((b) => this.access.expired(b)))
            throw new DocaError('expired', 'Acesso vencido ou indisponível. Revise e faça uma nova partida.');
    }
    async preflight(p) {
        if ((await trusted(p.root)).fingerprint !== p.fingerprint)
            throw new DocaError('conflict', 'A configuração mudou durante a prévia.');
        const reuse = p.steps.filter((step) => step.reuse);
        if (reuse.length)
            await this.resources.health();
        const table = reuse.length ? await listeners() : undefined;
        for (const step of p.steps) {
            this.check(step.profiles);
            if (!step.reuse) {
                const runtime = await executable(step.recipe, step.dir, p.root);
                if (runtime.runtime !== step.runtime || runtime.version !== step.version)
                    throw new DocaError('conflict', 'O runtime mudou desde a prévia. Confira a versão antes de iniciar.');
            }
            // A prior grant can still be valid for a running service but superseded for new starts.
            if (step.profiles.length)
                await this.access.materialize(step.profiles);
            if (!step.reuse)
                continue;
            const run = this.runs.find((r) => r.id === step.reuse);
            const active = this.handles.get(step.reuse);
            if (!run ||
                run.status !== 'ready' ||
                !active ||
                !this.resources.healthy(run) ||
                !(await readiness(active.handle, run, active.step, table)))
                throw new DocaError('unavailable', 'A dependência mudou. Refaça a prévia.');
        }
    }
    async start(p) {
        const current = await trusted(p.root);
        if (current.fingerprint !== p.fingerprint)
            throw new DocaError('conflict', 'O checkout mudou desde a prévia.');
        const created = [];
        const byId = new Map();
        try {
            for (const step of p.steps) {
                this.check(step.profiles);
                if (step.reuse) {
                    const reused = this.runs.find((r) => r.id === step.reuse && r.status === 'ready' && this.handles.has(r.id));
                    if (!reused)
                        throw new DocaError('unavailable', 'A dependência mudou. Refaça a prévia.');
                    this.check(reused.profiles);
                    if (reused.profiles.length)
                        await this.access.materialize(reused.profiles);
                    byId.set(step.recipe.id, reused);
                    continue;
                }
                const r = step.recipe;
                const needs = r.needs.map((k) => byId.get(k));
                const deadlines = [...step.profiles.map((b) => b.until), ...needs.map((r) => r.deadline)].filter((t) => t !== undefined);
                const run = {
                    deadline: deadlines.length ? Math.min(...deadlines) : undefined,
                    id: randomUUID(),
                    root: p.root,
                    recipe: r.id,
                    environment: r.environment,
                    created: Date.now(),
                    git: p.git,
                    dir: step.dir,
                    origin: p.origin,
                    owner: p.owner,
                    status: 'starting',
                    dependencies: needs.map((v) => v.id),
                    resourceIds: [],
                    request: p.request,
                    port: step.port,
                    database: r.database,
                    profiles: step.profiles,
                    processes: [],
                    fingerprint: p.fingerprint,
                    explicit: r.id === p.recipe,
                    probe: r.health.type,
                };
                this.runs.push(run);
                created.push(run);
                byId.set(r.id, run);
                this.event(run, 'Prévia confirmada. Verificando dependências.');
                await this.persist();
                await this.resources.acquire(run, step, () => this.persist());
                const verify = () => {
                    this.check(run.profiles);
                    if (run.deadline !== undefined && Date.now() >= run.deadline)
                        fail('expired', 'O prazo de uma dependência venceu durante a partida.');
                    for (const dep of needs) {
                        this.check(dep.profiles);
                        if (dep.status !== 'ready' || !this.handles.get(dep.id)?.handle.alive)
                            fail('dependency', 'Uma dependência saiu durante a partida.');
                    }
                };
                verify();
                if ((await trusted(p.root)).fingerprint !== p.fingerprint)
                    fail('conflict', 'Entrada alterada antes da partida.');
                if (step.port) {
                    const table = await listeners();
                    if (owners(table, step.port).length)
                        throw new DocaError('port_busy', 'Porta ocupada após a prévia. O dono foi preservado.');
                    const lease = await localPort(step.port);
                    await lease.release();
                }
                const cmd = invocation(step);
                const keyValues = await this.access.materialize(run.profiles);
                if (step.database?.protocol === 'postgres' && keyValues.DB_USER && keyValues.DB_PASSWORD) {
                    keyValues.PGUSER = keyValues.DB_USER;
                    keyValues.PGPASSWORD = keyValues.DB_PASSWORD;
                }
                Object.assign(cmd.env, keyValues);
                const hidden = [...new Set(Object.values(keyValues))].sort((a, b) => b.length - a.length);
                verify();
                const handle = await launch(cmd, (line) => this.log(run.id, line), hidden, run.deadline);
                this.handles.set(run.id, { handle, step });
                run.identity = handle.identity;
                await this.persist();
                await waitReady(handle, run, step, verify);
                verify();
                run.status = 'ready';
                this.event(run, 'Critério de prontidão confirmado • ' + run.probe);
                await this.persist();
            }
            return byId.get(p.recipe);
        }
        catch (e) {
            const why = publicError(e);
            for (const r of created.reverse()) {
                try {
                    await this.stopOne(r, why.code === 'expired' ? 'expired' : 'failed', why.message);
                }
                catch {
                    r.issue = 'Falha na reversão. Verifique o grupo e os recursos da execução.';
                }
            }
            await this.persist();
            throw e;
        }
    }
    async stopOne(run, final, why) {
        run.status = 'stopping';
        run.reason = why;
        const m = this.handles.get(run.id);
        try {
            const verifyPort = !!m || !!(run.issue && run.ended);
            if (m) {
                await stopManaged(m.handle);
                this.handles.delete(run.id);
            }
            run.ended ??= Date.now();
            run.listener = undefined;
            run.processes = [];
            // Once our process group is gone, a new listener must not keep our tunnel or database alive.
            await this.resources.release(run);
            if (verifyPort && run.port) {
                const holder = owners(await listeners(), run.port)[0];
                if (holder)
                    throw new DocaError('port_busy', 'O grupo saiu. A porta ' + run.port + ' está ocupada pelo PID ' + holder.pid + '.', 'O novo processo foi preservado. Confira a lista de portas.');
            }
            run.status = final;
            run.issue = undefined;
            this.event(run, why);
        }
        catch (e) {
            run.issue = publicError(e).message;
            run.status = 'failed';
            this.event(run, run.issue);
            throw e;
        }
        finally {
            await this.persist();
        }
    }
    consumers(run) {
        return this.runs.filter((v) => (live(v.status) || this.handles.has(v.id)) && v.dependencies.includes(run.id));
    }
    async stopTree(run, why, final, cascade, ancestors = new Set()) {
        if (ancestors.has(run.id))
            return;
        const path = new Set([...ancestors, run.id]);
        const consumers = this.consumers(run);
        if (consumers.length && !cascade)
            throw new DocaError('shared', 'Outra execução ainda depende deste serviço.', 'Pare primeiro os consumidores.');
        let problem;
        for (const next of consumers) {
            try {
                await this.stopTree(next, why, final, true, path);
            }
            catch (e) {
                problem ??= e;
            }
        }
        if (this.consumers(run).length)
            throw problem ?? new DocaError('shared', 'Um consumidor ainda não confirmou a saída.');
        if (live(run.status) || this.handles.has(run.id) || run.issue) {
            try {
                await this.stopOne(run, final, why);
            }
            catch (e) {
                problem ??= e;
            }
        }
        if (!this.handles.has(run.id))
            for (const dep of run.dependencies) {
                const child = this.runs.find((r) => r.id === dep);
                if (child && live(child.status) && !child.explicit && !this.consumers(child).length) {
                    try {
                        await this.stopTree(child, 'Último consumidor encerrado.', 'stopped', false, path);
                    }
                    catch (e) {
                        problem ??= e;
                    }
                }
            }
        if (problem)
            throw problem;
    }
    async tick() {
        if (this.tickRunning)
            return;
        this.tickRunning = true;
        try {
            await this.serial(async () => {
                const alive = this.runs.filter((r) => live(r.status));
                for (const r of alive) {
                    if (!live(r.status))
                        continue;
                    const expired = r.profiles.find((p) => this.access.expired(p));
                    if (expired) {
                        const revoked = this.access.isRevoked?.(expired);
                        await this.stopTree(r, (revoked ? 'Acesso revogado • ' : 'Acesso vencido • ') +
                            expired.scope +
                            ' · ' +
                            expired.profile +
                            ' · ' +
                            expired.version, revoked ? 'revoked' : 'expired', true);
                    }
                    else if (!this.handles.get(r.id)?.handle.alive)
                        await this.stopTree(r, 'O processo encerrou fora do Doca.', 'failed', true);
                }
                if (alive.length && Date.now() - this.lastCheck > 2500) {
                    this.lastCheck = Date.now();
                    await this.resources.health();
                    const table = await listeners();
                    let changed = false;
                    for (const run of alive) {
                        const active = this.handles.get(run.id);
                        if (!active || !live(run.status))
                            continue;
                        const ready = this.resources.healthy(run) &&
                            run.dependencies.every((id) => this.runs.find((v) => v.id === id)?.status === 'ready') &&
                            (await readiness(active.handle, run, active.step, table));
                        const next = ready ? 'ready' : 'unhealthy';
                        if (run.status !== next) {
                            run.status = next;
                            run.reason = ready ? undefined : 'Processo vivo sem confirmação de saúde ou dependência.';
                            this.event(run, run.reason ?? 'Saúde restabelecida.');
                            changed = true;
                        }
                    }
                    if (changed)
                        await this.persist();
                }
            });
            this.tickIssue = undefined;
        }
        catch (e) {
            this.tickIssue = publicError(e).message;
        }
        finally {
            this.tickRunning = false;
        }
    }
    async shutdown() {
        return this.serial(async () => {
            for (const r of [...this.runs].reverse())
                if (live(r.status))
                    await this.stopTree(r, 'Supervisor encerrado.', 'stopped', true);
        });
    }
    async execute(input) {
        const req = validateControl(input);
        if (req.op === 'status')
            return { view: this.view() };
        if ((await requireRoot(req.root)) !== req.root)
            throw new DocaError('invalid_root', 'Use o caminho físico do checkout.');
        if (req.op === 'list')
            return {
                view: {
                    ...this.view(),
                    unlocked: this.access.versions?.(keyFor(req.root)),
                    recovery: this.receipts.filter((r) => r.root === req.root).map(pending),
                    runs: this.runs.filter((r) => r.root === req.root),
                    resources: this.resources
                        .view()
                        .filter((u) => this.runs.some((r) => r.root === req.root && u.consumers.includes(r.id))),
                },
            };
        return this.serial(async () => {
            const find = () => this.runs.find((r) => r.id === req.runId && r.root === req.root);
            if (req.op === 'recover') {
                const receipt = this.receipts.find((r) => r.root === req.root && r.runId === req.runId);
                if (!receipt)
                    throw new DocaError('not_found', 'Nenhum recurso exclusivo pendente para esta execução.');
                const result = await reconcile(req, receipt, this.runs, this.resources.view(), owned);
                if ('released' in result && result.released) {
                    this.receipts = this.receipts.filter((v) => v !== receipt);
                    await this.persist();
                }
                return { recovery: result };
            }
            const existing = this.runs.find((r) => r.explicit && operationKey(r) === operationKey(req));
            if (['plan', 'start', 'restart'].includes(req.op) && existing) {
                if (req.recipe && req.recipe !== existing.recipe)
                    fail('conflict', 'ID de operação já utilizado por outra receita.');
                return { run: existing, replay: true };
            }
            if (req.op === 'plan') {
                if (!req.recipe)
                    throw new DocaError('invalid_params', 'Informe a receita.');
                for (const [k, p] of this.plans)
                    if (p.expires <= Date.now())
                        this.plans.delete(k);
                const p = await plan(req, this.runs, this.access.check);
                if (this.receipts.some((r) => p.steps.some((s) => s.database?.port === r.port || s.resources.some((v) => v.published === r.port))))
                    throw new DocaError('recovery_required', 'Uma dependência ainda pertence à sessão anterior.', 'Revise a recuperação antes de usar essa porta.');
                this.plans.set(p.confirm, p);
                return { plan: p };
            }
            if (req.op === 'start' || req.op === 'restart') {
                const p = this.plans.get(req.confirm ?? '');
                if (!p ||
                    p.expires <= Date.now() ||
                    operationKey(p) !== operationKey(req) ||
                    p.recipe !== req.recipe ||
                    p.restartId !== (req.op === 'restart' ? req.runId : undefined))
                    throw new DocaError('preview_required', 'Prévia ausente, vencida ou de outra operação.');
                this.plans.delete(p.confirm);
                await this.preflight(p);
                let previous;
                if (req.op === 'restart') {
                    const old = (previous = find());
                    if (!old || old.recipe !== p.recipe || !canControl(old, req.root, req.origin, req.owner))
                        throw new DocaError('not_owned', 'Execução fora da sua autorização.');
                    if (this.consumers(old).length)
                        throw new DocaError('shared', 'Há consumidores ativos.');
                    if (live(old.status))
                        await this.stopOne(old, 'stopped', 'Reinício explícito.');
                }
                try {
                    return { run: await this.start(p) };
                }
                finally {
                    for (const id of previous?.dependencies ?? []) {
                        const child = this.runs.find((r) => r.id === id);
                        if (child && live(child.status) && !child.explicit && !this.consumers(child).length)
                            await this.stopTree(child, 'Último consumidor encerrado.', 'stopped', false);
                    }
                }
            }
            const run = find();
            if (!run)
                throw new DocaError('not_found', 'Execução não encontrada neste checkout.');
            if (req.op === 'get')
                return { run };
            if (req.op === 'logs')
                return { run, logs: this.logs.get(run.id) ?? [] };
            if (req.op === 'stop') {
                if (!canControl(run, req.root, req.origin, req.owner))
                    throw new DocaError('not_owned', 'Somente o criador ou o usuário no painel pode encerrar a execução.');
                await this.stopTree(run, 'Parada solicitada.', 'stopped', false);
                return { run };
            }
            throw new DocaError('invalid_params', 'Operação inválida.');
        });
    }
}

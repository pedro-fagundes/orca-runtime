import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'
import { fixtures, minute, processTree } from './fixtures.ts'
import { alive, clock, dbNames } from './model.ts'
import type {
  Port,
  Profile,
  ProfileState,
  Result,
  Run,
  RuntimeBridge,
  RuntimeEvent,
  Scenario,
  Snapshot,
  Start,
  Tunnel,
  Worktree,
} from './model.ts'

type Level = RuntimeEvent['level']
const ok = (id?: string): Result => ({ ok: true, id })
const fail = (error: string): Result => ({ ok: false, error })
const active = (r: Run) => alive(r) || r.state === 'Preparando'
const minDeadline = (...values: (number | undefined)[]) => {
  const valid = values.filter((v): v is number => v != null)
  return valid.length ? Math.min(...valid) : undefined
}
const deadline = (p: Profile) => minDeadline(p.expires, p.localUntil)
const dbContainer = (db: Start['db']) => (db === 'stack' ? 'pg' : db === 'test' ? 'pg-test' : undefined)
const remote = (i: Start) => i.db === 'remote' || i.env === 'Develop remoto' || i.env === 'Homologação'

export function profileState(p: Profile, now: number): ProfileState {
  if (p.expires != null && p.expires <= now) return 'Expirada'
  if (p.localUntil != null && p.localUntil <= now) return 'Prazo local vencido'
  if (p.unavailable) return 'Validação indisponível'
  if (p.renew) return 'Renovação necessária'
  if (p.expires == null && p.type !== 'Longa duração') return 'Expiração desconhecida'
  if (p.expires != null && p.expires - now <= 10 * minute) return 'Expira em breve'
  return 'Válida'
}

export function blocked(p: Profile, now: number, strict: boolean) {
  switch (profileState(p, now)) {
    case 'Expirada':
      return 'Credencial expirada. Atualize o perfil ' + p.name + '.'
    case 'Prazo local vencido':
      return 'Prazo local vencido. Revise o limite de uso.'
    case 'Validação indisponível':
      return 'Validação indisponível. Verifique a conexão e tente novamente.'
    case 'Renovação necessária':
      return 'Autentique novamente o perfil ' + p.name + '.'
    case 'Expiração desconhecida':
      if (strict && !p.localUntil) return 'Modo estrito. Informe a expiração ou defina um prazo local de uso.'
  }
}
export const newWorktreePath = (w: Worktree, branch: string) =>
  w.path.slice(0, w.path.lastIndexOf('/') + 1) + w.repo + '-' + branch.replaceAll('/', '-')

export function tunnelFor(s: Snapshot, profile: Profile): Tunnel {
  // A renewed profile must not silently replace the identity of a live session.
  const existing =
    s.tunnels.find((t) => t.profile === profile.id && t.profileVersion === profile.version) ??
    s.tunnels.find(
      (t) => t.profile === profile.id && !t.connected && !s.runs.some((r) => active(r) && r.tunnel === t.id),
    )
  if (existing) return existing
  const occupied = new Set([...ports(s, true).map((p) => p.port), ...s.tunnels.map((t) => t.port)])
  let port = 15433
  while (occupied.has(port)) port++
  return {
    id: 'ssm-' + profile.id + '-' + profile.version,
    name: 'Develop · ' + profile.name,
    type: 'SSM',
    port,
    target: 'db.dev.aurora.example:5432',
    profile: profile.id,
    profileVersion: profile.version,
    connected: false,
    reachable: false,
    managed: true,
  }
}

/** Reservations are checked in the preflight only. The Ports view displays live listeners. */
function ports(s: Snapshot, reserved = false): Port[] {
  const bind = '127.0.0.1'
  const list: Port[] = [
    {
      port: 5432,
      protocol: 'TCP',
      bind,
      owner: 'PostgreSQL local',
      kind: 'tool',
      ownerId: 'pg-local',
      pid: 1503,
    },
    {
      port: 5353,
      protocol: 'UDP',
      bind: '0.0.0.0',
      owner: 'mDNSResponder',
      kind: 'tool',
      ownerId: 'mdns',
      pid: 881,
    },
  ]
  for (const r of s.runs) {
    if (!active(r) || !r.port) continue
    const listener = r.processes.find((p) => p.port != null)
    if (listener || reserved)
      list.push({
        port: listener?.port ?? r.port,
        protocol: 'TCP',
        bind,
        owner: r.name,
        kind: r.tool ? 'tool' : 'run',
        ownerId: r.id,
        pid: listener?.pid,
      })
  }
  for (const c of s.containers)
    if (c.running || (reserved && s.runs.some((r) => active(r) && r.container === c.id))) {
      for (const p of c.ports)
        if (p.host)
          list.push({
            port: p.host,
            protocol: 'TCP',
            bind: '0.0.0.0',
            owner: c.name,
            kind: 'container',
            ownerId: c.id,
            internal: p.internal,
          })
    }
  for (const t of s.tunnels)
    if (t.connected || (reserved && s.runs.some((r) => active(r) && r.tunnel === t.id))) {
      list.push({ port: t.port, protocol: 'TCP', bind, owner: t.name, kind: 'tunnel', ownerId: t.id })
    }
  return list.sort((a, b) => a.port - b.port)
}

type Issues = Partial<
  Record<
    | 'directory'
    | 'runtime'
    | 'dependencies'
    | 'port'
    | 'database'
    | 'tunnel'
    | 'credential'
    | 'databaseCredential',
    string
  >
>
export function preflight(s: Snapshot, input: Start): Issues {
  const errors: Issues = {}
  const tree = s.worktrees.find((w) => w.id === input.worktree)
  const recipe = s.recipes.find((r) => r.id === input.recipe)
  const profile = s.profiles.find((p) => p.id === input.profile)
  const port = input.port ?? recipe?.port
  const previous = s.runs.find((r) => r.id === input.replace)
  if (!tree || (s.scenario === 'Diretório removido' && tree.id === 'main')) {
    errors.directory = 'Diretório removido. Selecione outro worktree.'
  } else if (input.branch) {
    const branch = input.branch
    if (
      !tree.branch ||
      !/^[\p{L}\d_][\p{L}\d./_-]{0,79}$/u.test(branch) ||
      /\.\.|\/\/|\/$|\.$|\.lock$|\/\./.test(branch)
    ) {
      errors.directory = 'Nome de branch inválido. Escolha um nome simples em um repositório Git.'
    } else if (
      s.worktrees.some(
        (w) => w.path === newWorktreePath(tree, branch) || (w.repo === tree.repo && w.branch === branch),
      )
    ) {
      errors.directory = 'Checkout já existente. Escolha o worktree da branch ou outro nome.'
    }
  }
  if (
    !recipe ||
    !tree ||
    !recipe.projects.includes(tree.project) ||
    (recipe.id === 'script') === !!tree.branch
  )
    errors.runtime = 'Selecione uma receita deste projeto.'
  else if (s.scenario === 'Runtime ausente' && recipe.id === 'api')
    errors.runtime =
      'Node.js ' + recipe.version + ' ausente. Selecione outra receita ou restaure a demonstração.'
  if (
    input.replace &&
    (!previous?.managed || ['Preparando', 'Iniciando', 'Parando', 'Falha ao parar'].includes(previous.state))
  ) {
    errors.dependencies =
      'A execução anterior ainda não pode ser substituída. Verifique o estado e os processos.'
  }
  if (recipe?.id === 'web' && s.scenario === 'Runtime ausente' && !matchingApi(s, input))
    errors.dependencies = 'A API depende de um runtime ausente. Restaure a demonstração.'
  const used = ports(s, true).filter(
    (p) => p.protocol === 'TCP' && (p.kind !== 'run' || p.ownerId !== input.replace),
  )
  if (recipe?.port != null) {
    const owner = used.find((p) => p.port === port)
    if (!port || !Number.isInteger(port) || port > 65535 || port < 1)
      errors.port = 'Porta inválida. Use um inteiro de 1 a 65535.'
    else if (recipe.fixed && recipe.port !== port)
      errors.port = 'Esta receita exige a porta ' + recipe.port + '.'
    else if (owner)
      errors.port =
        'Porta ' + port + ' ocupada por ' + owner.owner + (owner.pid ? ' · PID ' + owner.pid : '') + '.'
  } else if (input.port != null) errors.port = 'A receita selecionada não usa porta.'
  const container = s.containers.find((c) => c.id === dbContainer(input.db))
  if (container) {
    const host = container.ports[0]?.host
    if (!s.docker) errors.database = 'Docker indisponível no contexto orbstack. Reconecte o engine.'
    else if (
      !container.running &&
      host &&
      (port === host || used.some((p) => p.port === host && p.kind !== 'container'))
    ) {
      errors.database = 'A porta ' + host + ' do banco já está reservada. Verifique Portas.'
    }
  }
  if (profile) {
    const reason =
      profile.scope === 'Banco'
        ? 'Esse perfil só permite acesso ao banco. Escolha um perfil com acesso à AWS.'
        : blocked(profile, s.now, s.strict)
    if (reason) errors.credential = reason
  } else if (remote(input) || input.profile) errors.credential = 'Selecione um perfil AWS para este ambiente.'

  const needsDatabase = input.db === 'remote' || (input.recipe === 'web' && apiDb(s, input) === 'remote')
  if (needsDatabase) {
    const dbId = input.databaseProfile ?? input.profile
    const database = s.profiles.find((p) => p.id === dbId)
    if (!database || database.scope === 'AWS') {
      errors.databaseCredential = 'Selecione um perfil com acesso ao banco remoto.'
    } else {
      const reason = blocked(database, s.now, s.strict)
      if (reason && dbId !== profile?.id) errors.databaseCredential = reason
      const t = tunnelFor(s, database)
      if (t.connected && !t.reachable)
        errors.tunnel = 'Destino inacessível. Verifique o túnel ' + t.name + '.'
      else if (t.port === port || used.some((p) => p.port === t.port && p.ownerId !== t.id))
        errors.tunnel = 'Porta do túnel ocupada (' + t.port + ').'
    }
  }
  return errors
}

/** Match the complete context. Never attach a Web run to an API using a different database identity. */
function compatibleApi(r: Run, i: Start) {
  if (
    !r.managed ||
    r.recipe !== 'api' ||
    r.worktree !== i.worktree ||
    r.env !== i.env ||
    r.profile !== i.profile ||
    r.id === i.replace
  )
    return false
  if (i.db !== 'none' && r.db !== i.db) return false
  if (r.db !== 'remote') return !i.databaseProfile
  return (r.databaseProfile ?? r.profile) === (i.databaseProfile ?? i.profile)
}
export function matchingApi(s: Snapshot, i: Start) {
  if (i.branch) return undefined
  return s.runs.find(
    (r) =>
      compatibleApi(r, i) &&
      ['Preparando', 'Iniciando', 'Pronto'].includes(r.state) &&
      (!r.profile || r.profileVersion === s.profiles.find((p) => p.id === r.profile)?.version) &&
      (!r.databaseProfile ||
        r.databaseVersion === s.profiles.find((p) => p.id === r.databaseProfile)?.version),
  )
}
export function dormantApi(s: Snapshot, i: Start) {
  if (i.branch) return undefined
  return s.runs.find((r) => compatibleApi(r, i) && !active(r))
}
export function apiDb(s: Snapshot, i: Start): Start['db'] {
  if (i.db !== 'none') return i.db
  return matchingApi(s, i)?.db ?? dormantApi(s, i)?.db ?? (remote(i) || i.databaseProfile ? 'remote' : 'none')
}
export function apiPort(s: Snapshot, i: Start): number {
  const live = matchingApi(s, i)
  if (live?.port) return live.port
  const reserved = new Set(
    ports(s, true)
      .filter((p) => p.protocol === 'TCP')
      .map((p) => p.port),
  )
  if (i.port) reserved.add(i.port)
  let port = dormantApi(s, i)?.port ?? 3000
  if (reserved.has(port)) port = 3000
  while (reserved.has(port)) port++
  return port
}
function addEvent(s: Snapshot, message: string, runId?: string, level: Level = 'info') {
  s.events.unshift({ message, time: s.now, runId, level })
  if (s.events.length > 400) s.events.length = 400
  const run = runId ? s.runs.find((r) => r.id === runId) : undefined
  if (run) {
    run.logs.push(clock(s.now) + '  ' + message)
    if (run.logs.length > 180) run.logs.shift()
  }
}
function openTunnel(s: Snapshot, t: Tunnel, p: Profile) {
  t.connected = t.reachable = true
  t.profileVersion = p.version
  t.deadline = deadline(p)
  addEvent(s, t.type + ' · ' + t.name + ' conectado em 127.0.0.1:' + t.port + '.', undefined, 'success')
}
function releaseTunnels(s: Snapshot, r: Run) {
  const t = s.tunnels.find((t) => t.id === r.tunnel)
  if (!t?.managed || !t.connected || s.runs.some((o) => active(o) && o.tunnel === t.id)) return
  t.connected = t.reachable = false
  addEvent(s, 'Túnel ' + t.type + ' encerrado. Nenhuma execução restante.', r.id)
}

/**
 * In-memory supervisor. Its clock is independent of view subscriptions. Every
 * command commits an atomic snapshot. Browser suspension is reconciled against
 * wall time, but closing the page destroys this mock and its whole inventory.
 */
export class MockRuntimeBridge implements RuntimeBridge {
  readonly store = createStore<Snapshot>(() => fixtures())
  private interval?: ReturnType<typeof setInterval>
  private wallTime = Date.now()
  private sampledAt = this.wallTime
  private serial = 100
  private generation = 0

  constructor(autoClock = typeof window !== 'undefined') {
    if (autoClock) this.interval = setInterval(() => this.tick(), 1000)
  }
  dispose() {
    clearInterval(this.interval)
    this.generation++
  }
  private later(ms: number, job: () => void) {
    const version = this.generation
    setTimeout(() => {
      if (version === this.generation) {
        this.tick()
        job()
      }
    }, ms)
  }
  private get current() {
    return this.store.getState()
  }
  private copy(): Snapshot {
    const s = this.current
    return { ...structuredClone({ ...s, events: [] }), events: s.events.slice() }
  }
  private commit(s: Snapshot) {
    this.store.setState(s, true)
  }
  listExecutions = () => this.current.runs
  listUnassigned = () => this.current.runs.filter((r) => !r.worktree && !r.tool)
  listCredentialMetadata = () => this.current.profiles
  listPorts = () => ports(this.current)
  listTunnels = () => this.current.tunnels
  listContainers = () => this.current.containers
  subscribeEvents = (listener: (e: RuntimeEvent) => void) =>
    this.store.subscribe((s, prev) => {
      const end = s.events.indexOf(prev.events[0])
      if (end < 0) {
        if (s.events.length) listener(s.events[0])
        return
      }
      for (let i = end - 1; i >= 0; i--) listener(s.events[i])
    })
  record = (message: string, runId?: string, level: Level = 'info') => {
    const s = this.copy()
    addEvent(s, message, runId, level)
    this.commit(s)
  }
  reset = (scenario: Scenario = 'Dia normal') => {
    this.wallTime = Date.now()
    this.generation++
    this.serial = 100
    this.sampledAt = this.wallTime
    const s = fixtures(scenario, this.wallTime)
    addEvent(s, 'Cenário · ' + scenario)
    if (!s.docker)
      addEvent(s, 'Docker indisponível no contexto orbstack. Última leitura preservada.', undefined, 'error')
    if (scenario === 'Carga elevada') {
      const r = s.runs.find((x) => x.id === 'worker')!
      r.cpu = 92.7
      r.memory = 1520
      addEvent(s, 'Boreal Worker · CPU acima de 90%. Confira os processos da fila.', r.id, 'warning')
    }
    if (scenario === 'Destino inacessível') {
      s.tunnels.find((t) => t.id === 'ssm')!.reachable = false
      for (const r of s.runs.filter((x) => x.id === 'remote' || x.id === 'web')) {
        r.state = 'Degradado'
        r.reason = 'O SSM está conectado, mas o banco remoto não respondeu. Verifique o destino em Túneis.'
        addEvent(s, r.reason, r.id, 'warning')
      }
    }
    if (scenario === 'Falha ao parar' || scenario === 'PID reutilizado') {
      const run = s.runs.find((r) => r.id === 'local')!
      const listener = run.processes.find((p) => p.port)!
      run.state = 'Falha ao parar'
      if (scenario === 'PID reutilizado') listener.start = s.now - 45000
      run.reason =
        scenario === 'PID reutilizado'
          ? 'PID ' +
            listener.pid +
            ' reutilizado. O início diverge do registro original. Nenhum sinal enviado. Porta ' +
            run.port +
            ' ainda ocupada.'
          : 'PID ' +
            listener.pid +
            ' não respondeu à parada. A porta ' +
            run.port +
            ' continua ocupada. Tente parar novamente.'
      addEvent(s, run.reason, run.id, 'error')
    }
    this.reconcile(s)
    this.commit(s)
  }
  private tick() {
    const now = Date.now()
    const delta = now - this.wallTime
    if (delta <= 0) return
    this.wallTime = now
    const old = this.current
    const time = old.now + delta
    const lastScan = !old.paused && time - old.lastScan >= 5000 ? time : old.lastScan
    const crossed =
      old.runs.some(
        (r) =>
          active(r) &&
          ((r.deadline != null && r.deadline <= time) ||
            (r.databaseDeadline != null && r.databaseDeadline <= time)) &&
          r.state !== 'Parando' &&
          r.state !== 'Falha ao parar',
      ) ||
      old.tunnels.some((t) => t.connected && t.deadline != null && t.deadline <= time) ||
      old.profiles.some(
        (p) => p.expires != null && old.now < p.expires - 10 * minute && time >= p.expires - 10 * minute,
      )
    const sample = !old.paused && time - this.sampledAt >= 10000
    if (!crossed && !sample) {
      this.store.setState({ now: time, lastScan })
      return
    }
    const s = this.copy()
    s.now = time
    s.lastScan = lastScan
    if (delta > minute) addEvent(s, 'Relógio retomado. Prazos e processos reconciliados.')
    this.reconcile(s, old.now)
    if (sample) {
      this.sampledAt = time
      // Emit one fresh measurement on return, never replay invented sleep history.
      for (const r of s.runs) {
        if (!r.managed || r.state !== 'Pronto') continue
        const n = (Math.floor(time / 10000) + (r.processes[0]?.pid ?? 0)) % 17
        const output = r.port
          ? 'GET /health 200 OK · ' + (7 + n) + ' ms'
          : r.recipe === 'worker' || r.recipe === 'jobs'
            ? 'Fila processada · ' + n + ' tarefas'
            : 'Tarefa em execução'
        r.logs.push(clock(time) + '  ' + output)
        if (r.logs.length > 180) r.logs.shift()
        r.cpu =
          r.cpu >= 90
            ? 91 + n * 0.3
            : Math.max(0.2, Math.min(9.9, Math.round((r.cpu + (n - 8) * 0.05) * 10) / 10))
        r.memory += (n % 3) - 1
      }
    }
    this.commit(s)
  }
  advance = (minutes: number, sleep = false) => {
    if (!Number.isFinite(minutes) || minutes < 0) return
    const s = this.copy()
    const previous = s.now
    s.now += minutes * minute
    this.wallTime = Date.now()
    if (!s.paused) s.lastScan = s.now
    addEvent(
      s,
      sleep
        ? 'Retorno do repouso após ' + minutes + ' min. Prazos reavaliados antes de reconectar.'
        : 'Relógio avançado em ' + minutes + ' min.',
    )
    this.reconcile(s, previous)
    this.commit(s)
  }
  expire = (id: string) => {
    const s = this.copy()
    const p = s.profiles.find((p) => p.id === id)
    if (!p) return
    p.expires = s.now
    for (const r of [...s.runs, ...s.tunnels])
      if (r.profile === p.id && r.profileVersion === p.version) r.deadline = s.now
    for (const r of s.runs) {
      if (
        r.db === 'remote' &&
        (r.databaseProfile ?? r.profile) === id &&
        (r.databaseVersion ?? r.profileVersion) === p.version
      )
        r.databaseDeadline = s.now
    }
    addEvent(s, p.name + ' v' + p.version + ' expirada por simulação.', undefined, 'warning')
    this.reconcile(s)
    this.commit(s)
  }
  private reconcile(s: Snapshot, previous = s.now) {
    for (const p of s.profiles) {
      if (
        p.expires &&
        previous < p.expires - 10 * minute &&
        p.expires - 10 * minute <= s.now &&
        p.expires > s.now
      )
        addEvent(s, p.name + ' · expira em até 10 minutos.', undefined, 'warning')
      if (p.expires && previous < p.expires && p.expires <= s.now)
        addEvent(
          s,
          p.name + ' v' + p.version + ' expirada. Atualize a credencial para retomar.',
          undefined,
          'warning',
        )
    }
    // Keep the first invalidated lease when several deadlines pass during sleep.
    const impacted = new Map<string, { id: string; time: number; reason: string }>()
    for (const r of s.runs) {
      if (!r.managed || !active(r)) continue
      const tunnel = s.tunnels.find((t) => t.id === r.tunnel)
      const dbLimit = minDeadline(r.databaseDeadline, tunnel?.deadline)
      const time = minDeadline(r.deadline, dbLimit)
      if (time == null || time > s.now) continue
      const isDb = dbLimit === time && (r.deadline == null || dbLimit < r.deadline)
      const id = isDb ? (r.databaseProfile ?? r.profile) : r.profile
      if (!id) continue
      const p = s.profiles.find((o) => o.id === id)
      const version = isDb ? (r.databaseVersion ?? r.profileVersion) : r.profileVersion
      const local = isDb
        ? (r.databaseLocalDeadline ?? (!r.databaseProfile ? r.localDeadline : undefined))
        : r.localDeadline
      const source =
        local === time || (p?.version === version && p?.localUntil === time)
          ? 'Prazo local vencido'
          : p?.version !== version
            ? 'Prazo da credencial vencido'
            : isDb && p?.expires !== time && tunnel?.deadline === time
              ? 'Prazo do túnel vencido'
              : 'Credencial expirada'
      const reason = source + ' · ' + (isDb ? 'Banco' : 'AWS') + ' · ' + p?.name + ' v' + version
      impacted.set(r.id, { id, time, reason })
    }
    // Propagate only through declared dependencies. A Web process does not
    // receive a database credential when its only link is the upstream API.
    const queue = [...impacted.keys()]
    for (const key of queue) {
      const cause = impacted.get(key)!
      for (const r of s.runs) {
        if (!r.managed || !active(r) || !r.deps.includes(key)) continue
        const previous = impacted.get(r.id)
        if (previous && previous.time <= cause.time) continue
        impacted.set(r.id, { ...cause, reason: 'Dependência indisponível · ' + cause.reason })
        queue.push(r.id)
      }
    }
    for (const [id, cause] of [...impacted].reverse()) {
      const run = s.runs.find((r) => r.id === id)!
      if (run.state === 'Parando' || run.state === 'Falha ao parar') continue
      run.blockedBy = cause.id
      this.stop(s, run, cause.reason)
    }
    for (const t of s.tunnels) {
      if (t.managed && t.connected && t.deadline != null && t.deadline <= s.now) {
        t.connected = t.reachable = false
        addEvent(s, t.type + ' · ' + t.name + ' encerrado ao vencer o prazo da sessão.', undefined, 'warning')
      }
    }
  }
  private stop(s: Snapshot, run: Run, cause?: string) {
    run.state = 'Parando'
    run.reason = cause
    addEvent(
      s,
      (cause ? cause + '. ' : '') + 'Encerrando os processos de ' + run.name + '.',
      run.id,
      cause ? 'warning' : 'info',
    )
    this.later(870, () => {
      const next = this.copy()
      const r = next.runs.find((x) => x.id === run.id)
      if (!r || r.state !== 'Parando') return
      const mismatch = r.processes.find((p) => p.start !== r.started)
      if (mismatch) {
        r.state = 'Falha ao parar'
        r.reason =
          'PID ' +
          mismatch.pid +
          ' reutilizado. Nenhum sinal enviado. Porta ' +
          r.port +
          ' permanece ocupada.'
        addEvent(next, r.reason, r.id, 'error')
      } else {
        r.processes = []
        r.cpu = r.memory = 0
        r.state = cause ? 'Aguardando credencial' : 'Parado'
        releaseTunnels(next, r)
        for (const dep of next.runs.filter((x) => x.deps.includes(r.id) && x.state === 'Pronto')) {
          dep.state = 'Degradado'
          dep.reason = 'Dependência parada · ' + r.name + '. Reinicie a dependência para restaurar o serviço.'
          addEvent(next, dep.reason, dep.id, 'warning')
        }
        const msg = cause
          ? 'Aguardando credencial. Atualize o perfil e inicie novamente.'
          : 'Parada confirmada.'
        addEvent(
          next,
          msg +
            (r.port ? ' Porta ' + r.port + ' liberada.' : '') +
            (r.container ? ' Banco e volume preservados.' : ''),
          r.id,
          cause ? 'warning' : 'success',
        )
      }
      this.commit(next)
    })
  }
  stopExecution = (id: string) => {
    const s = this.copy()
    const run = s.runs.find((r) => r.id === id)
    if (!run?.managed) return fail('Processo apenas observado. Encerre-o no terminal de origem.')
    if (!active(run) || run.state === 'Parando') return fail('A execução já está parada ou em encerramento.')
    this.stop(s, run)
    this.commit(s)
    return ok(id)
  }
  restartExecution = (id: string): Result => {
    const r = this.current.runs.find((r) => r.id === id)
    if (!r?.managed || !r.worktree)
      return fail('Selecione uma receita e um worktree para iniciar uma execução gerenciada.')
    const linkedApi = this.current.runs.find((api) => api.recipe === 'api' && r.deps.includes(api.id))
    return this.startRecipe({
      replace: id,
      databaseProfile: r.databaseProfile ?? (r.db === 'none' ? linkedApi?.databaseProfile : undefined),
      worktree: r.worktree,
      recipe: r.recipe,
      port: r.port,
      env: r.env,
      db: r.db,
      profile: r.profile,
    })
  }
  startRecipe = (input: Start): Result => {
    this.tick()
    const s = this.copy()
    const problem = Object.values(preflight(s, input))[0]
    if (problem) {
      addEvent(s, problem, input.replace, 'warning')
      this.commit(s)
      return fail(problem)
    }
    let tree = s.worktrees.find((w) => w.id === input.worktree)!
    if (input.branch) {
      tree = {
        ...tree,
        id: 'wt-' + ++this.serial,
        branch: input.branch,
        path: newWorktreePath(tree, input.branch),
      }
      s.worktrees.push(tree)
      addEvent(s, 'Checkout criado · ' + tree.path + ' · ' + tree.commit, undefined, 'success')
    }
    const opts = { ...input, branch: undefined, worktree: tree.id }
    const deps: string[] = []
    if (opts.recipe === 'web') {
      let api = matchingApi(s, opts)
      if (!api) {
        const old = dormantApi(s, opts)
        const db = apiDb(s, opts)
        const apiInput: Start = { ...opts, recipe: 'api', port: apiPort(s, opts), db, replace: old?.id }
        const issue = Object.values(preflight(s, apiInput))[0]
        if (issue) return fail('API · ' + issue)
        api = this.prepare(s, apiInput, [])
      }
      deps.push(api.id)
    }
    const run = this.prepare(s, opts, deps)
    this.commit(s)
    return ok(run.id)
  }
  private prepare(s: Snapshot, i: Start, deps: string[]): Run {
    const tree = s.worktrees.find((w) => w.id === i.worktree)!
    const recipe = s.recipes.find((r) => r.id === i.recipe)!
    const profile = s.profiles.find((p) => p.id === i.profile)
    const old = s.runs.find((r) => r.id === i.replace)
    const seq = ++this.serial
    const database =
      i.db === 'remote' ? s.profiles.find((p) => p.id === (i.databaseProfile ?? i.profile)) : undefined
    const separate = database && database.id !== profile?.id ? database : undefined
    const t = database ? tunnelFor(s, database) : undefined
    if (t && database && !t.connected) {
      t.profileVersion = database.version
      t.deadline = deadline(database)
    }
    if (t && !s.tunnels.some((x) => x.id === t.id)) s.tunnels.push(t)
    const port = i.port ?? recipe.port
    const run: Run = {
      id: 'run-' + seq,
      name: recipe.name,
      recipe: recipe.id,
      runtime: recipe.runtime,
      version: recipe.version,
      command: recipe.command,
      env: i.env,
      db: i.db,
      port,
      managed: true,
      origin: i.origin === 'IA' ? 'IA' : 'Painel',
      worktree: tree.id,
      path: tree.path,
      processes: [],
      logs: [],
      profile: profile?.id,
      profileVersion: profile?.version,
      localDeadline: profile?.localUntil,
      deadline: profile ? deadline(profile) : undefined,
      databaseProfile: separate?.id,
      databaseVersion: separate?.version,
      databaseLocalDeadline: database?.localUntil,
      databaseDeadline: database ? minDeadline(deadline(database), t?.deadline) : undefined,
      container: dbContainer(i.db),
      tunnel: t?.id,
      deps,
      started: s.now,
      state: 'Preparando',
      cpu: 0,
      memory: 0,
    }
    const replacing = old && active(old)
    if (old) {
      const index = s.runs.indexOf(old)
      s.runs.splice(index, replacing ? 0 : 1, run)
      if (replacing) this.stop(s, old)
      for (const dep of s.runs) {
        if (
          dep.deps.includes(old.id) &&
          old.worktree === run.worktree &&
          old.env === run.env &&
          old.recipe === run.recipe
        ) {
          dep.deps = dep.deps.map((id) => (id === old.id ? run.id : id))
          if (dep.state === 'Pronto') {
            dep.state = 'Degradado'
            dep.reason = 'Aguardando a prontidão da API.'
          }
        }
      }
    } else s.runs.unshift(run)
    addEvent(
      s,
      'Preparando ' + run.name + ' · ' + (tree.branch || tree.repo) + ' · ' + dbNames[run.db] + '.',
      run.id,
    )
    if (deps.length) addEvent(s, 'Aguardando a prontidão da API · ' + deps[0] + '.', run.id)
    const start = () => {
      const next = this.copy()
      const r = next.runs.find((x) => x.id === run.id)
      if (!r || r.state !== 'Preparando') return
      const previous = next.runs.find((x) => x.id === i.replace)
      const dependency = next.runs.find((x) => r.deps.includes(x.id))
      if (
        previous?.state === 'Parando' ||
        dependency?.state === 'Preparando' ||
        dependency?.state === 'Iniciando'
      ) {
        this.later(225, start)
        return
      }
      if (previous && active(previous))
        return this.failStart(next, r, 'Parada anterior não confirmada. Verifique o listener sobrevivente.')
      if (previous) next.runs = next.runs.filter((o) => o !== previous)
      if (r.deps.length && dependency?.state !== 'Pronto')
        return this.failStart(next, r, 'A API não ficou pronta. Confira a execução ' + r.deps[0] + '.')
      const c = next.containers.find((o) => o.id === r.container)
      if (c) {
        if (!next.docker)
          return this.failStart(next, r, 'Docker indisponível em orbstack. Tente conectar novamente.')
        if (!c.running) {
          c.running = true
          c.health = 'Saudável'
          addEvent(next, c.name + ' iniciado com o volume existente.', r.id)
        }
        const scope = r.db === 'test' ? ' · base isolada test_' + tree.id.replaceAll('-', '_') : ''
        addEvent(next, 'PostgreSQL saudável · ' + c.name + scope + '.', r.id)
      }
      const tunnel = next.tunnels.find((x) => x.id === r.tunnel)
      if (tunnel && database) {
        if (!tunnel.connected) {
          openTunnel(next, tunnel, database)
          tunnel.deadline = minDeadline(tunnel.deadline, r.databaseDeadline)
        }
        addEvent(next, tunnel.type + ' conectado · destino acessível.', r.id)
      }
      r.state = 'Iniciando'
      r.started = next.now
      const pid = 46000 + seq * 5
      r.processes = processTree(r, pid)
      r.cpu = 1.6
      r.memory = recipe.runtime === 'Python' ? 94 : 138
      addEvent(next, r.command + ' · PID ' + pid + '.', r.id)
      this.commit(next)
      this.later(880, () => {
        const checked = this.copy()
        const current = checked.runs.find((x) => x.id === r.id)
        if (!current || current.state !== 'Iniciando') return
        if (current.port && checked.scenario === 'Divergência de porta') {
          // Alter only the mock listener, never the port requested in the recipe.
          const listener = current.processes.find((p) => p.port != null)!
          const inUse = ports(checked, true)
          let alternate = 4100
          while (inUse.some((p) => p.port === alternate)) alternate++
          listener.port = alternate
        }
        const actual = ports(checked).find((p) => p.ownerId === current.id)
        if (current.port && actual?.port !== current.port) {
          return this.failStart(
            checked,
            current,
            'Porta divergente. Solicitada ' +
              current.port +
              ', observada ' +
              (actual?.port ?? 'nenhuma') +
              '. Processos próprios encerrados. Revise a receita.',
          )
        }
        if (current.deps.some((id) => !checked.runs.some((dep) => dep.id === id && dep.state === 'Pronto'))) {
          return this.failStart(checked, current, 'API indisponível. Reinicie a dependência.')
        }
        current.state = 'Pronto'
        addEvent(
          checked,
          current.name +
            ' pronto · ' +
            (current.port
              ? 'porta ' + current.port + ' verificada · GET /health 200'
              : 'tarefa ativa sem porta') +
            '.',
          current.id,
          'success',
        )
        for (const dep of checked.runs.filter(
          (o) => o.state === 'Degradado' && o.deps.includes(current.id),
        )) {
          dep.state = 'Pronto'
          dep.reason = undefined
          addEvent(checked, 'Dependência restabelecida · ' + current.name + '.', dep.id, 'success')
        }
        this.commit(checked)
      })
    }
    this.later(replacing ? 1050 : 720, start)
    return run
  }
  private failStart(s: Snapshot, r: Run, reason: string) {
    r.state = 'Falhou'
    r.processes = []
    r.cpu = r.memory = 0
    r.reason = reason
    releaseTunnels(s, r)
    addEvent(s, reason, r.id, 'error')
    this.commit(s)
  }
  linkObservedProcess = (id: string, worktree: string) => {
    const s = this.copy()
    const run = s.runs.find((r) => r.id === id)
    const tree = s.worktrees.find((w) => w.id === worktree)
    if (!run || run.managed || run.tool || !tree) return fail('Processo ou worktree indisponível.')
    run.worktree = tree.id
    run.ignored = false
    addEvent(
      s,
      run.name +
        ' vinculado a ' +
        tree.project +
        ' · ' +
        (tree.branch || tree.repo) +
        '. Apenas observação. Caminho e credenciais preservados.',
      id,
      'success',
    )
    this.commit(s)
    return ok(id)
  }
  ignore = (id: string, ignore: boolean) => {
    const s = this.copy()
    const r = s.runs.find((x) => x.id === id)
    if (!r || r.managed || r.worktree || r.tool) return
    r.ignored = ignore
    addEvent(s, r.name + (ignore ? ' ignorado nas listas de atenção.' : ' restaurado em Sem vínculo.'), id)
    this.commit(s)
  }
  updateCredentialReference = (id: string, meta: { expires?: number; localUntil?: number }) => {
    this.tick()
    const s = this.copy()
    const p = s.profiles.find((x) => x.id === id)
    if (!p) return fail('Perfil não encontrado.')
    if ([meta.expires, meta.localUntil].some((t) => t != null && (!Number.isFinite(t) || t <= s.now)))
      return fail('Selecione um horário futuro.')
    p.expires = meta.expires
    p.localUntil = meta.localUntil
    p.version++
    p.validated = s.now
    p.renew = p.unavailable = false
    addEvent(
      s,
      p.name + ' v' + p.version + ' disponível. Execuções existentes mantêm sua versão. Retomada manual.',
      undefined,
      'success',
    )
    this.commit(s)
    return ok(id)
  }
  setLocalDeadline = (id: string, until?: number) => {
    this.tick()
    const s = this.copy()
    const p = s.profiles.find((x) => x.id === id)
    if (!p) return fail('Perfil não encontrado.')
    if (until != null && (!Number.isFinite(until) || until <= s.now))
      return fail('O prazo local precisa estar no futuro.')
    p.localUntil = until
    // Existing leases can be tightened, never silently extended.
    for (const r of [...s.runs, ...s.tunnels])
      if (r.profile === id && r.profileVersion === p.version) {
        r.deadline = minDeadline(deadline(p), r.deadline)
        if ('processes' in r && until != null) r.localDeadline = minDeadline(r.localDeadline, until)
      }
    for (const r of s.runs) {
      if (
        r.db !== 'remote' ||
        (r.databaseProfile ?? r.profile) !== id ||
        (r.databaseVersion ?? r.profileVersion) !== p.version
      )
        continue
      r.databaseDeadline = minDeadline(deadline(p), r.databaseDeadline)
      r.databaseLocalDeadline = minDeadline(until, r.databaseLocalDeadline)
    }
    addEvent(
      s,
      p.name +
        (until
          ? ' · limite local até ' + clock(until) + ' BRT.'
          : ' · limite local removido para novas execuções.') +
        ' Validade AWS inalterada.',
    )
    this.commit(s)
    return ok(id)
  }
  validate = (id: string) => {
    const s = this.copy()
    const p = s.profiles.find((o) => o.id === id)
    if (!p) return fail('Perfil não encontrado.')
    p.unavailable = false
    p.validated = s.now
    addEvent(s, p.name + ' · validação de identidade concluída. Expiração inalterada.', undefined, 'success')
    this.commit(s)
    return ok(id)
  }
  toggleContainer = (id: string) => {
    const s = this.copy()
    const c = s.containers.find((x) => x.id === id)
    if (!c || !s.docker) return fail('Contexto Docker indisponível. Reconecte o orbstack.')
    if (s.runs.some((r) => active(r) && r.container === id))
      return fail('Container em uso. Encerre as execuções dependentes primeiro.')
    if (
      !c.running &&
      ports(s, true).some((p) => p.protocol === 'TCP' && c.ports.some((ep) => ep.host === p.port))
    )
      return fail('Porta publicada ocupada. Veja o proprietário em Portas.')
    c.running = !c.running
    c.health = c.running ? 'Saudável' : 'Parado'
    addEvent(s, c.name + (c.running ? ' iniciado.' : ' parado. Volume preservado.'), undefined, 'success')
    this.commit(s)
    return ok(id)
  }
  toggleTunnel = (id: string) => {
    this.tick()
    const s = this.copy()
    const t = s.tunnels.find((x) => x.id === id)
    if (!t?.managed) return fail('Túnel não gerenciado.')
    if (s.runs.some((r) => active(r) && r.tunnel === id))
      return fail('Túnel em uso. Encerre as execuções dependentes primeiro.')
    if (t.connected) {
      t.connected = t.reachable = false
      addEvent(s, t.name + ' desconectado.')
    } else {
      const p = s.profiles.find((p) => p.id === t.profile)!
      if (p.scope === 'AWS') return fail('O túnel exige um perfil com acesso ao banco.')
      const issue = blocked(p, s.now, s.strict)
      if (issue) return fail(issue)
      if (ports(s, true).some((p) => p.protocol === 'TCP' && p.port === t.port))
        return fail('Porta do túnel em uso. Consulte Portas.')
      openTunnel(s, t, p)
    }
    this.commit(s)
    return ok(id)
  }
  checkTarget = (id: string) => {
    this.tick()
    const s = this.copy()
    const tunnel = s.tunnels.find((t) => t.id === id)
    if (!tunnel?.connected) return fail('Conecte o transporte antes de verificar o destino.')
    tunnel.reachable = true
    addEvent(s, 'Destino acessível · ' + tunnel.target, undefined, 'success')
    for (const r of s.runs) {
      if (
        r.state === 'Degradado' &&
        r.reason?.startsWith('O SSM') &&
        (r.tunnel === id ||
          r.deps.some((d) =>
            s.runs.find((dep) => dep.id === d && dep.tunnel === id && dep.state === 'Pronto'),
          ))
      ) {
        r.state = 'Pronto'
        r.reason = undefined
        addEvent(s, 'Conectividade restabelecida. Prontidão verificada.', r.id, 'success')
      }
    }
    this.commit(s)
    return ok(id)
  }
  retryDocker = () => {
    const s = this.copy()
    s.docker = true
    addEvent(s, 'Conexão restabelecida · Docker no contexto orbstack.', undefined, 'success')
    this.commit(s)
  }
  setStrict = (strict: boolean) => {
    const s = this.copy()
    s.strict = strict
    addEvent(
      s,
      'Modo estrito ' + (strict ? 'ativado.' : 'desativado.'),
      undefined,
      strict ? 'info' : 'warning',
    )
    this.commit(s)
  }
  pauseScan = (paused: boolean) => {
    const s = this.copy()
    s.paused = paused
    if (!paused) s.lastScan = s.now
    addEvent(s, paused ? 'Coleta pausada. O relógio de expiração continua ativo.' : 'Coleta retomada.')
    this.commit(s)
  }
  scan = () => {
    this.tick()
    const s = this.copy()
    s.lastScan = s.now
    addEvent(
      s,
      s.docker ? 'Inventário atualizado.' : 'Coleta parcial. Docker indisponível.',
      undefined,
      s.docker ? 'success' : 'warning',
    )
    this.reconcile(s)
    this.commit(s)
  }
}

export const bridge = new MockRuntimeBridge()
export const useRuntime = () => useStore(bridge.store)

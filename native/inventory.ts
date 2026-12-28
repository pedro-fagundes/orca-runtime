import { randomUUID } from 'node:crypto'
import { basename, dirname } from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  version,
  type Checkout,
  type Evidence,
  type Observed,
  type ProcessInfo,
  type Snapshot,
  type Warning,
  type Workspace,
} from './model.ts'
import { readProcesses, groupProcesses } from './processes.ts'
import { home, inside, gitCache, parallel, physical, type GitReader } from './tools.ts'
import { readDocker } from './docker.ts'

type WorkspaceEntry = Pick<Workspace, 'id' | 'name' | 'path' | 'kind' | 'branch' | 'hostId'> & {
  projectId?: string | null
  project?: string | null
  status?: { terminalCount: number }
}
export type ProjectEntry = { id: string; name: string; hostId: string | null; path: string }
export type WorkspaceSource = {
  workspaces(): Promise<{ workspaces: WorkspaceEntry[]; truncated: boolean; statusTruncated?: boolean }>
  projects(): Promise<{ projects: ProjectEntry[]; truncated: boolean }>
  terminals(id: string): Promise<{ terminals: { id: string }[]; truncated: boolean }>
  agents?(
    id: string,
  ): Promise<{ agents: { terminalId: string | null; agent: string | null; state: string }[] }>
}
export function isLocal(w: WorkspaceEntry, projects: ProjectEntry[]) {
  if (w.hostId !== null) return w.hostId === 'local'
  // A group may have no recorded host. Require an explicit local project and exact path.
  return (
    w.kind === 'folder' &&
    !!w.projectId &&
    projects.some((p) => p.id === w.projectId && p.hostId === 'local' && p.path === w.path)
  )
}
export async function readWorkspaces(source: WorkspaceSource, warnings: Warning[], git: GitReader) {
  const [list, projectList] = await Promise.allSettled([source.workspaces(), source.projects()])
  if (list.status !== 'fulfilled') throw list.reason
  const result = list.value
  const projects = projectList.status === 'fulfilled' ? projectList.value.projects : []
  if (
    projectList.status === 'rejected' ||
    projectList.value.truncated ||
    result.truncated ||
    result.statusTruncated
  )
    warnings.push({
      source: 'Orca',
      reason: 'Lista parcial de workspaces ou projetos.',
      action: 'Confira a conexão e recarregue o painel.',
    })
  let partial = false
  const workspaces = await parallel(result.workspaces, 3, async (w) => {
    const local = isLocal(w, projects)
    const path = local ? await physical(w.path) : undefined
    const isHome = path === home || path === '/'
    const entry: Workspace = {
      id: w.id,
      projectId: w.projectId ?? null,
      name: w.name,
      kind: w.kind,
      project: w.project ?? projects.find((p) => p.id === w.projectId)?.name ?? w.name,
      path: path ?? w.path,
      branch: w.branch?.replace(/^refs\/heads\//, '') || null,
      hostId: w.hostId,
      local,
      home: isHome,
      exists: !!path,
      terminals: null,
      terminalCount: w.status?.terminalCount ?? null,
      agents: null,
    }
    if (!local) return entry
    if (!path)
      warnings.push({
        source: 'Orca',
        reason: 'Pasta inacessível • ' + w.name,
        action: 'Localize a pasta ou corrija a permissão.',
      })
    if (path && !isHome) entry.git = await git(path)
    const [t, a] = await Promise.allSettled([source.terminals(w.id), source.agents?.(w.id)])
    if (t.status === 'fulfilled') {
      entry.terminals = t.value.terminals.map((v) => v.id)
      if (t.value.truncated) partial = true
    } else partial = true
    if (a.status === 'fulfilled' && a.value) {
      entry.agents = a.value.agents.map((v) => ({ terminalId: v.terminalId, kind: v.agent, state: v.state }))
    } else partial = true
    return entry
  })
  if (partial)
    warnings.push({
      source: 'Orca',
      reason: 'Terminais ou agentes parcialmente disponíveis.',
      action: 'Verifique o acesso e a API 1.10 do Orca.',
    })
  return workspaces
}
export function associate(cwd: string | undefined, git: Checkout | undefined, ws: Workspace[]): Evidence {
  const none: Evidence = {
    certainty: 'desconhecida',
    reason: 'Sem checkout registrado para este diretório.',
    git,
  }
  if (!cwd || cwd === '/' || cwd === home) return { ...none, reason: 'Sem diretório de projeto verificável.' }
  const candidates = ws.filter((w) => w.local && w.exists && !w.home)
  const paths = candidates.filter((w) => inside(w.path, cwd)).sort((a, b) => b.path.length - a.path.length)
  const w = paths[0]
  if (w && paths[1]?.path === w.path)
    return { ...none, reason: 'O diretório pertence a mais de um workspace.' }
  if (git) {
    const other = candidates.filter((v) => v.git?.common === git.common && v.git.root !== git.root)
    const sameProject = new Set(other.map((v) => v.projectId).filter(Boolean))
    // A linked checkout may come from a repository inside a registered folder.
    // Keep it at project scope. A common directory says nothing about the active workspace.
    if (!w && !other.length && basename(git.common) === '.git' && dirname(git.common) !== git.root) {
      const roots = candidates
        .filter((v) => inside(v.path, dirname(git.common)))
        .sort((a, b) => b.path.length - a.path.length)
      const origin = roots[0]
      if (origin?.projectId && roots[1]?.path !== origin.path)
        return {
          ...none,
          projectId: origin.projectId,
          certainty: 'provável',
          reason: 'O diretório Git comum fica em um subprojeto. O checkout não está aberto como workspace.',
        }
    }
    if (sameProject.size === 1 && w?.git?.root !== git.root)
      return {
        ...none,
        projectId: other.find((v) => v.projectId)?.projectId ?? undefined,
        certainty: 'confirmada',
        reason: 'Mesmo repositório Git, checkout diferente.',
      }
  }
  if (!w) return none
  const match = git && w.git?.root === git.root && w.git.head === git.head
  return {
    workspaceId: w.id,
    projectId: w.projectId ?? undefined,
    git,
    certainty: match ? 'confirmada' : 'provável',
    reason: match
      ? 'Caminho físico, raiz Git e revisão coincidem.'
      : 'Pasta física dentro do workspace. O checkout pode ser um subprojeto.',
  }
}
export function describe(
  members: ProcessInfo[],
  table: Map<number, ProcessInfo>,
  evidence: Evidence,
): Observed {
  const p = members[0]
  const parent = table.get(p.ppid)
  const namedTool =
    p.kind === 'aux' ||
    (p.kind === 'node' && parent?.name === 'ChatGPT' && p.cwd === '/') ||
    ['Orca', 'codex', 'Ollama', 'ollama', 'OrbStack Helper'].includes(p.name)
  const category = namedTool
    ? 'tool'
    : p.kind === 'tunnel'
      ? 'transport'
      : p.kind === 'other'
        ? 'listener'
        : 'runtime'
  const label = members.find((v) => v.listeners.length && v.cwd)?.cwd ?? p.cwd
  const name = category === 'runtime' && label && label !== home && label !== '/' ? basename(label) : p.name
  return {
    ...evidence,
    id: p.pid + '@' + p.started,
    name,
    kind: p.kind,
    category,
    processes: members,
    cwd: p.cwd,
    origin: parent
      ? 'Externa • pai ' + parent.name + ' (' + p.ppid + '). Autoria desconhecida.'
      : 'Externa • autoria desconhecida.',
  }
}
export async function collect(
  source: WorkspaceSource,
  signal: AbortSignal,
): Promise<Omit<Snapshot, 'epoch' | 'revision'>> {
  const start = performance.now()
  const warnings: Warning[] = []
  const git = gitCache(signal)
  const [spaces, os, containers] = await Promise.allSettled([
    readWorkspaces(source, warnings, git),
    readProcesses(warnings, signal),
    readDocker(warnings, signal),
  ])
  signal.throwIfAborted()
  if (
    spaces.status === 'rejected' &&
    ['capability_denied', 'consent_required', 'not_permitted'].includes(spaces.reason?.code)
  )
    throw spaces.reason
  if (spaces.status === 'rejected')
    warnings.push({
      source: 'Orca',
      reason: 'Sem lista de workspaces.',
      action: 'Confira o acesso de leitura e atualize.',
    })
  if (os.status === 'rejected')
    warnings.push({
      source: 'macOS',
      reason: 'Processos indisponíveis.',
      action: 'Confirme se o host é um Mac e se ps está acessível.',
    })
  if (containers.status === 'rejected')
    warnings.push({
      source: 'Docker',
      reason: 'Coleta interrompida.',
      action: 'Atualize para tentar novamente.',
    })
  const workspaces = spaces.status === 'fulfilled' ? spaces.value : []
  const docker =
    containers.status === 'fulfilled'
      ? containers.value
      : { available: false, engine: 'Docker', context: null, containers: [] }
  const groups: Observed[] = []
  const infer = async (dir?: string) => {
    const path = await physical(dir)
    const gitDir = path && path !== home && path !== '/' ? await git(path) : undefined
    return associate(path, gitDir, workspaces)
  }
  if (os.status === 'fulfilled') {
    const { rows, table } = os.value
    const groupList = groupProcesses(rows, table)
    groups.push(
      ...(await parallel(groupList, 4, async (members) => {
        const leader = members[0]
        const proof = await infer(leader.cwd)
        return describe(members, table, proof)
      })),
    )
    if (rows.some((p) => ['node', 'python'].includes(p.kind) && !p.cwd))
      warnings.push({
        source: 'Diretório',
        reason: 'Há processos sem diretório visível.',
        action: 'Veja Sem vínculo ou confira o acesso do macOS.',
      })
  }
  await parallel(docker.containers, 3, async (c) => Object.assign(c, await infer(c.cwd)))
  signal.throwIfAborted()
  return {
    version,
    at: Date.now(),
    elapsed: Math.round(performance.now() - start),
    groups,
    workspaces,
    docker,
    warnings,
  }
}

export class Inventory {
  private cache?: Snapshot
  private pending?: Promise<Snapshot>
  private started = 0
  private cacheStarted = 0
  private generation = 0
  private cacheGeneration = -1
  private collectingGeneration = -1
  invalidate() {
    this.generation++
  }
  private controller?: AbortController
  readonly epoch = randomUUID()
  constructor(
    private readonly read: (signal: AbortSignal) => ReturnType<typeof collect>,
    private readonly publish: (revision: number) => void,
  ) {}
  async get(refresh: boolean, signal: AbortSignal) {
    signal.throwIfAborted()
    const requested = Date.now()
    // A long scan can finish after an application has started. A late manual refresh
    // queues one fresh pass. Concurrent callers still share the same collection.
    if (
      this.pending &&
      (this.collectingGeneration !== this.generation ||
        (refresh && (requested - this.started >= 500 || requested < this.started)))
    ) {
      await this.pending
      signal.throwIfAborted()
    }
    const age = this.cache ? Date.now() - (refresh ? this.cacheStarted : this.cache.at) : Infinity
    if (
      !this.pending &&
      this.cache &&
      this.cacheGeneration === this.generation &&
      age >= 0 &&
      age < (refresh ? 500 : 4500)
    )
      return this.cache
    if (!this.pending) {
      this.started = Date.now()
      this.collectingGeneration = this.generation
      const control = (this.controller = new AbortController())
      const timeout = setTimeout(() => control.abort(), 13500)
      this.pending = this.read(control.signal)
        .then((data) => {
          control.signal.throwIfAborted()
          this.cacheGeneration = this.collectingGeneration
          this.cacheStarted = this.started
          this.cache = { ...data, epoch: this.epoch, revision: (this.cache?.revision ?? 0) + 1 }
          this.publish(this.cache.revision)
          return this.cache
        })
        .finally(() => {
          clearTimeout(timeout)
          this.pending = undefined
        })
    }
    // Caller cancellation never cancels a collection in use by a different frame.
    const result = await this.pending
    signal.throwIfAborted()
    return result
  }
  stop() {
    this.controller?.abort()
  }
}

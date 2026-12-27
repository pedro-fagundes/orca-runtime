// JSON shared by the isolated HTML frame and the worker. No machine-specific defaults.
export const version = '0.3.0'
export type Warning = { source: string; reason: string; action: string }
export type Checkout = { root: string; common: string; branch: string; head: string }
export type Workspace = {
  id: string
  projectId: string | null
  name: string
  project: string
  path: string
  kind: 'worktree' | 'folder'
  branch: string | null
  hostId: string | null
  local: boolean
  home: boolean
  exists: boolean
  git?: Checkout
  terminals: string[] | null
  terminalCount: number | null
  agents: { terminalId: string | null; kind: string | null; state: string }[] | null
}
export type Kind = 'node' | 'python' | 'aux' | 'tunnel' | 'other'
export type Identity = { pid: number; ppid: number; group: number; started: string }
export type ProcessInfo = Identity & {
  tty: string
  name: string
  cpu: number
  rss: number
  kind: Kind
  cwd?: string
  executable?: string
  listeners: string[]
  children: number[]
}
export type Evidence = {
  workspaceId?: string
  projectId?: string
  git?: Checkout
  certainty: 'confirmada' | 'provável' | 'desconhecida'
  reason: string
}
export type Observed = Evidence & {
  id: string
  name: string
  kind: Kind
  processes: ProcessInfo[]
  cwd?: string
  category: 'runtime' | 'tool' | 'listener' | 'transport'
  managedId?: string
  linked?: boolean
  origin: string
}
export type Container = Evidence & {
  id: string
  name: string
  image: string
  state: string
  project: string
  service: string
  cwd?: string
  ports: string
  networks: string[]
  volumes: string[]
  depends: string[]
  health: string | null
  bindings: { internal: string; published: string[] }[]
}
export type Docker = { context: string | null; engine: string; available: boolean; containers: Container[] }
export type Snapshot = {
  version: string
  epoch: string
  revision: number
  at: number
  elapsed: number
  warnings: Warning[]
  workspaces: Workspace[]
  groups: Observed[]
  managed?: import('./control.ts').View
  docker: Docker
}
export type Scope = 'workspace' | 'project' | 'host' | 'unlinked'
export function visible(row: Evidence, scope: Scope, context?: Workspace): boolean {
  if (scope === 'host') return true
  if (scope === 'unlinked') return !row.workspaceId && !row.projectId
  if (!context?.local || context.home || !context.exists) return false
  return scope === 'project' && context.projectId
    ? row.projectId === context.projectId
    : row.workspaceId === context.id
}
export type Request = { op: string; refresh: boolean; epoch?: string; revision?: number }
export type Reply = { op: string; data: Snapshot | null }
export const operationPattern = /^[a-zA-Z0-9_-]{8,90}$/
export function validRequest(value: unknown): value is Request {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Request
  return (
    Object.keys(v).every((k) => ['op', 'refresh', 'epoch', 'revision'].includes(k)) &&
    typeof v.op === 'string' &&
    operationPattern.test(v.op) &&
    typeof v.refresh === 'boolean' &&
    (v.epoch === undefined || (typeof v.epoch === 'string' && operationPattern.test(v.epoch))) &&
    (v.revision === undefined || (Number.isSafeInteger(v.revision) && v.revision >= 0))
  )
}
export function assertSnapshot(v: unknown): asserts v is Snapshot {
  const data = v as Snapshot
  if (
    !data ||
    data.version !== version ||
    !operationPattern.test(data.epoch) ||
    !Number.isInteger(data.revision) ||
    !Number.isSafeInteger(data.at) ||
    !Array.isArray(data.warnings) ||
    !Array.isArray(data.workspaces) ||
    !data.workspaces.every(
      (w) => typeof w?.id === 'string' && typeof w.path === 'string' && typeof w.local === 'boolean',
    ) ||
    !Array.isArray(data.groups) ||
    !data.groups.every(
      (g) =>
        typeof g?.id === 'string' &&
        Array.isArray(g.processes) &&
        g.processes.length &&
        g.processes.every((p) => Number.isSafeInteger(p?.pid) && p.pid > 0 && Array.isArray(p.listeners)),
    ) ||
    !Array.isArray(data.docker?.containers) ||
    !data.docker.containers.every((c) => typeof c?.id === 'string' && Array.isArray(c.bindings))
  )
    throw Object.assign(new Error('Resposta incompatível. Recarregue o Doca.'), { code: 'incompatible' })
}

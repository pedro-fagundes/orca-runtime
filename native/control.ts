import type { Identity, Checkout } from './model.ts'
import type { Environment, Recipe, Database, Resource } from './schema.ts'

export type Origin = 'panel' | 'agent'
export type Status =
  | 'starting'
  | 'ready'
  | 'unhealthy'
  | 'stopping'
  | 'stopped'
  | 'failed'
  | 'expired'
  | 'revoked'
  | 'interrupted'
export const live = (s: Status) => ['starting', 'ready', 'unhealthy', 'stopping'].includes(s)
export type Binding = {
  profile: string
  scope: 'aws' | 'database'
  version: string
  until?: number
  deadline?: 'provider' | 'local' | 'permanent' | 'unknown'
}
export type Run = {
  id: string
  root: string
  recipe: string
  environment: Environment
  git?: Checkout
  dir: string
  created: number
  ended?: number
  status: Status
  reason?: string
  issue?: string
  origin: Origin
  owner: string
  request: string
  dependencies: string[]
  resourceIds: string[]
  profiles: Binding[]
  deadline?: number
  database?: string
  port?: number
  url?: string
  listener?: number
  identity?: Identity
  fingerprint: string
  probe: string
  explicit: boolean
  processes: number[]
}
export type Usage = {
  id: string
  type: 'ssh' | 'compose' | 'database'
  title: string
  exclusive: boolean
  consumers: string[]
  port: number
  transport: boolean
  destination: boolean | null
  identity?: Identity
  container?: string
  cause?: string
  context?: string
}
export type Step = {
  recipe: Recipe
  runtime: string
  version: string
  python?: { virtual: boolean; checked: number; skipped: number }
  dir: string
  port?: number
  requested?: number
  ownerPid?: number
  reuse?: string
  database?: Database
  resources: Resource[]
  profiles: Binding[]
}
export type Plan = {
  restartId?: string
  root: string
  git?: Checkout
  origin: Origin
  owner: string
  recipe: string
  request: string
  fingerprint: string
  confirm: string
  expires: number
  steps: Step[]
}
export type LogLine = { at: number; source: 'stdout' | 'stderr' | 'supervisor'; text: string }
export type Recovery = {
  runId: string
  root: string
  container: string
  service: string
  port: number
  context: string
  network?: string
}
export type View = {
  recovery?: Recovery[]
  runs: Run[]
  resources: Usage[]
  online: boolean
  unlocked?: { version: string; until: number }[]
  persistent?: boolean
  supervisor?: number
  version?: string
  lastCheck?: number
  issue?: string
}
export function canControl(r: Run, root: string, origin: Origin, owner: string) {
  return r.root === root && (origin === 'panel' || (r.origin === 'agent' && r.owner === owner))
}
export type Operation = 'status' | 'list' | 'plan' | 'start' | 'get' | 'stop' | 'restart' | 'logs' | 'recover'
export type Control = {
  op: Operation
  root: string
  origin: Origin
  owner: string
  request: string
  recipe?: string
  runId?: string
  confirm?: string
  port?: number
}
export type Result = {
  recovery?: Recovery & { confirm: string; released?: boolean; found: boolean; networkFound: boolean }
  view?: View
  run?: Run
  plan?: Plan
  logs?: LogLine[]
  replay?: boolean
}
export type Response =
  | { ok: true; result: Result }
  | { ok: false; error: { code: string; message: string; action: string } }

export function impact(runs: Run[], version: string) {
  const active = runs.filter((r) => live(r.status))
  const direct = new Set(active.filter((r) => r.profiles.some((b) => b.version === version)).map((r) => r.id))
  const affected = new Set(direct)
  for (let i = 0; i < active.length; i++) {
    const before = affected.size
    for (const r of active) if (r.dependencies.some((id) => affected.has(id))) affected.add(r.id)
    if (affected.size === before) break
  }
  return active
    .filter((r) => affected.has(r.id))
    .map((r) => ({ id: r.id, recipe: r.recipe, direct: direct.has(r.id) }))
}

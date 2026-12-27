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
  | 'interrupted'
export const live = (s: Status) => ['starting', 'ready', 'unhealthy', 'stopping'].includes(s)
export type Binding = { profile: string; scope: 'aws' | 'database'; version: string; until?: number }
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
export type View = {
  runs: Run[]
  resources: Usage[]
  online: boolean
  supervisor?: number
  version?: string
  lastCheck?: number
  issue?: string
}
export function canControl(r: Run, root: string, origin: Origin, owner: string) {
  return r.root === root && (origin === 'panel' || (r.origin === 'agent' && r.owner === owner))
}
export type Operation = 'status' | 'list' | 'plan' | 'start' | 'get' | 'stop' | 'restart' | 'logs'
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
export type Result = { view?: View; run?: Run; plan?: Plan; logs?: LogLine[]; replay?: boolean }
export type Response =
  | { ok: true; result: Result }
  | { ok: false; error: { code: string; message: string; action: string } }

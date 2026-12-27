export type Page =
  | 'Visão geral'
  | 'Projetos'
  | 'Sem vínculo'
  | 'Portas'
  | 'Containers'
  | 'Túneis'
  | 'Credenciais'
  | 'Eventos'
  | 'Agentes de IA'
export type Env = 'Local' | 'Teste' | 'Develop remoto' | 'Homologação'
export type State =
  | 'Parado'
  | 'Preparando'
  | 'Iniciando'
  | 'Pronto'
  | 'Degradado'
  | 'Parando'
  | 'Aguardando credencial'
  | 'Falhou'
  | 'Observado'
  | 'Falha ao parar'
export type Scenario =
  | 'Dia normal'
  | 'Porta ocupada'
  | 'Credencial expirando'
  | 'Credencial expirada'
  | 'Docker indisponível'
  | 'Processo sem vínculo'
  | 'Falha ao parar'
  | 'Divergência de porta'
  | 'PID reutilizado'
  | 'Diretório removido'
  | 'Runtime ausente'
  | 'Carga elevada'
  | 'Destino inacessível'
  | 'Acessos separados'
  | 'Configuração por IA'
export type Db = 'stack' | 'local' | 'test' | 'remote' | 'none'
export type Worktree = {
  id: string
  project: string
  repo: string
  path: string
  branch: string
  commit: string
} // '' branch for non-git
export type Recipe = {
  id: string
  name: string
  runtime: 'Node.js' | 'Python'
  version: string
  command: string
  port?: number
  fixed?: boolean
  source: string
  projects: string[]
}
export type Process = { pid: number; ppid: number; name: string; start: number; port?: number }
export type Run = {
  id: string
  name: string
  recipe: string
  runtime: 'Node.js' | 'Python'
  version: string
  command: string
  worktree?: string
  path: string
  env: Env
  state: State
  origin: 'Painel' | 'IA' | 'Terminal' | 'Desconhecida'
  managed: boolean
  port?: number
  started: number
  cpu: number
  memory: number
  processes: Process[]
  db: Db
  container?: string
  tunnel?: string
  profile?: string
  databaseProfile?: string
  databaseVersion?: number
  databaseDeadline?: number
  databaseLocalDeadline?: number
  blockedBy?: string
  profileVersion?: number
  deadline?: number
  localDeadline?: number
  deps: string[]
  reason?: string
  ignored?: boolean
  tool?: boolean
  suggestion?: string
  confidence?: 'Alta' | 'Baixa'
  logs: string[]
}
export type Profile = {
  id: string
  name: string
  scope?: 'AWS' | 'Banco' | 'AWS e banco'
  type: 'STS' | 'SSO' | 'Longa duração' | 'Desconhecida'
  version: number
  account: string
  role: string
  expires?: number
  localUntil?: number
  validated?: number
  unavailable?: boolean
  renew?: boolean
}
export type Tunnel = {
  id: string
  name: string
  type: 'SSM' | 'SSH'
  port: number
  target: string
  profile: string
  profileVersion: number
  deadline?: number
  connected: boolean
  reachable: boolean
  managed: boolean
}
export type Container = {
  id: string
  name: string
  image: string
  context: string
  compose: string
  worktree?: string
  running: boolean
  health: string
  shared: boolean
  ports: { host?: number; internal: number }[]
}
export type Port = {
  port: number
  protocol: 'TCP' | 'UDP'
  bind: string
  owner: string
  kind: 'run' | 'container' | 'tunnel' | 'tool'
  ownerId: string
  pid?: number
  internal?: number
}
export type RuntimeEvent = {
  time: number
  message: string
  runId?: string
  level: 'info' | 'success' | 'warning' | 'error'
}
export type Snapshot = {
  now: number
  scenario: Scenario
  docker: boolean
  strict: boolean
  paused: boolean
  lastScan: number
  runs: Run[]
  worktrees: Worktree[]
  recipes: Recipe[]
  profiles: Profile[]
  containers: Container[]
  tunnels: Tunnel[]
  events: RuntimeEvent[]
}
export type LaunchSeed = {
  databaseProfile?: string
  origin?: 'IA' | 'Painel'
  worktree?: string
  recipe?: string
  env?: Env
  db?: Db
  profile?: string
  port?: number
  replace?: string
  branch?: string
}
export type Start = LaunchSeed & { worktree: string; recipe: string; env: Env; db: Db } // branch => new worktree based on worktree
export type Result = { ok: boolean; error?: string; id?: string }
export interface RuntimeBridge {
  listExecutions(): Run[]
  listUnassigned(): Run[]
  listPorts(): Port[]
  listContainers(): Container[]
  listCredentialMetadata(): Profile[]
  listTunnels(): Tunnel[]
  subscribeEvents(listener: (e: RuntimeEvent) => void): () => void
  startRecipe(input: Start): Result
  stopExecution(id: string): Result
  restartExecution(id: string): Result
  linkObservedProcess(id: string, worktree: string): Result
  ignore(id: string, ignore: boolean): void
  updateCredentialReference(id: string, meta: { expires?: number; localUntil?: number }): Result
  setLocalDeadline(id: string, until?: number): Result
  toggleContainer(id: string): Result
  toggleTunnel(id: string): Result
  checkTarget(id: string): Result
  retryDocker(): void
  advance(minutes: number, sleep?: boolean): void
  expire(id: string): void
  reset(scenario?: Scenario): void
  record(message: string, runId?: string, level?: RuntimeEvent['level']): void
  setStrict(strict: boolean): void
  pauseScan(paused: boolean): void
  scan(): void
}
export interface OrcaRuntimeBridge extends RuntimeBridge {
  readonly transport: 'plugin.request'
}
export type ProfileState =
  | 'Válida'
  | 'Expira em breve'
  | 'Expirada'
  | 'Expiração desconhecida'
  | 'Validação indisponível'
  | 'Renovação necessária'
  | 'Prazo local vencido'
export const alive = (r: Run) =>
  ['Pronto', 'Observado', 'Degradado', 'Parando', 'Falha ao parar', 'Iniciando'].includes(r.state)
export const dbNames: Record<Db, string> = {
  stack: 'Stack local',
  local: 'PostgreSQL local',
  test: 'Teste isolado',
  remote: 'Develop remoto',
  none: 'Sem banco',
}
export const remaining = (t: number | undefined, now: number) =>
  t == null
    ? 'Sem prazo'
    : t <= now
      ? 'Expirada'
      : Math.ceil((t - now) / 60000) >= 60
        ? Math.floor(Math.ceil((t - now) / 60000) / 60) + 'h ' + (Math.ceil((t - now) / 60000) % 60) + 'm'
        : Math.ceil((t - now) / 60000) + ' min'
export const clock = (t: number) =>
  new Date(t).toLocaleTimeString('pt-BR', { hour12: false, timeZone: 'America/Sao_Paulo' })

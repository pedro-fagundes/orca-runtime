import { isAbsolute, normalize } from 'node:path'
import { DocaError, fail } from './storage.ts'

export const environments = ['local', 'test', 'develop', 'homologation'] as const
export type Environment = (typeof environments)[number]
export type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun'
export const managers: Manager[] = ['npm', 'pnpm', 'yarn', 'bun']
export type Port = { mode: 'fixed' | 'env' | 'arg'; value: number; key?: string }
export type Entry =
  | { kind: 'package'; manager: Manager; script: string }
  | { kind: 'file'; path: string }
  | { kind: 'module'; name: string; target?: string }
export type Probe = { type: 'http' | 'tcp' | 'process'; path?: string }
export type Resource = { id: string; file: string; service: string; internal: number; published: number }
export type Tunnel = {
  host: string
  user: string
  port: number
  target: string
  targetPort: number
  localPort: number
  identity?: string
  knownHosts?: string
}
export type Database = {
  id: string
  environment: Environment
  port: number
  protocol: 'postgres' | 'redis' | 'tcp'
  access?: string
  compose?: string
  tunnel?: Tunnel
}
export type Recipe = {
  id: string
  dir: string
  runtime: 'node' | 'python'
  version?: string
  entry: Entry
  port?: Port
  health: Probe
  needs: string[]
  compose: string[]
  environment: Environment
  database?: string
  aws?: string
}
export type Config = { version: 1; recipes: Recipe[]; resources: Resource[]; databases: Database[] }
export const emptyConfig = (): Config => ({ version: 1, recipes: [], resources: [], databases: [] })
export const idPattern = /^[a-z0-9][a-z0-9._-]{0,87}$/
const scriptPattern = /^[a-z0-9][a-z0-9:._-]{0,89}$/i
export const safeRelative = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length < 300 &&
  !isAbsolute(v) &&
  normalize(v) === v &&
  !v.includes('\\') &&
  !/[\x00-\x1f]/.test(v) &&
  !v
    .split('/')
    .some(
      (part) =>
        part === '..' ||
        part.startsWith('-') ||
        /^\.(?:env|aws|ssh|gnupg|git|config|credentials)/i.test(part),
    )
export const validPort = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 1024 && n <= 65535
const targetPort = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 65535
const validId = (v: unknown): v is string => typeof v === 'string' && idPattern.test(v)
const validEnv = (v: Environment) => environments.includes(v)
const validIds = (v: string[]) => Array.isArray(v) && v.every(validId) && new Set(v).size === v.length
const unique = (v: { id: string }[]) => Array.isArray(v) && v.length <= 150 && validIds(v.map((x) => x?.id))
function expect(value: unknown, description: string): asserts value {
  if (!value) throw new DocaError('invalid_config', 'Configuração inválida • ' + description)
}
export function fields(o: unknown, allowed: string) {
  const list = allowed.split(' ')
  return !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => list.includes(k))
}
const hostPattern = /^(?!.*\bprod(?:uction)?\b)[a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?$/i
function validateTunnel(t: Tunnel) {
  expect(
    fields(t, 'host user port target targetPort localPort identity knownHosts') &&
      typeof t.host === 'string' &&
      hostPattern.test(t.host) &&
      typeof t.target === 'string' &&
      hostPattern.test(t.target) &&
      typeof t.user === 'string' &&
      /^[a-z_][a-z0-9_-]{0,39}$/i.test(t.user) &&
      validPort(t.localPort) &&
      targetPort(t.port) &&
      targetPort(t.targetPort),
    'túnel SSH',
  )
  for (const path of [t.identity, t.knownHosts])
    expect(
      path === undefined || (typeof path === 'string' && /^[a-z0-9_][\w.-]{0,90}$/i.test(path)),
      'referência SSH',
    )
}
export function validate(input: unknown): Config {
  const c = input as Config
  expect(
    fields(c, 'version recipes resources databases') && c.version === 1,
    'versão ou atributos desconhecidos',
  )
  expect(
    unique(c.recipes) && unique(c.resources) && unique(c.databases),
    'IDs duplicados, ausentes ou inválidos',
  )
  for (const r of c.resources)
    expect(
      fields(r, 'id file service internal published') &&
        safeRelative(r.file) &&
        /^(?:.*\/)?(?:docker-)?compose(?:[.-][a-z0-9-]+)*\.ya?ml$/i.test(r.file) &&
        typeof r.service === 'string' &&
        scriptPattern.test(r.service) &&
        targetPort(r.internal) &&
        validPort(r.published),
      'recurso Compose',
    )
  for (const d of c.databases) {
    expect(
      fields(d, 'id environment port protocol access compose tunnel') &&
        validEnv(d.environment) &&
        validPort(d.port) &&
        ['postgres', 'redis', 'tcp'].includes(d.protocol) &&
        (!('access' in d) || validId(d.access)),
      'banco e referência de acesso',
    )
    if (d.tunnel !== undefined) {
      validateTunnel(d.tunnel)
      expect(
        d.tunnel.localPort === d.port && !d.compose && d.protocol !== 'tcp',
        'destino do túnel exige verificação de protocolo',
      )
    }
    if (d.environment === 'develop' || d.environment === 'homologation')
      expect(!!d.tunnel && !!d.access, 'ambiente remoto exige túnel e acesso de banco')
    if (d.compose !== undefined)
      expect(
        c.resources.some((r) => r.id === d.compose && r.published === d.port),
        'banco e porta Compose',
      )
  }
  for (const r of c.recipes) {
    expect(
      fields(r, 'id dir runtime version entry port health needs compose environment database aws') &&
        safeRelative(r.dir) &&
        ['node', 'python'].includes(r.runtime) &&
        validEnv(r.environment) &&
        validIds(r.needs) &&
        validIds(r.compose),
      'receita ou diretório',
    )
    expect(
      r.version === undefined ||
        (typeof r.version === 'string' && /^[v0-9a-z.*~^<>= |,-]{1,90}$/i.test(r.version)),
      'versão do runtime',
    )
    const e = r.entry
    expect(!!e, 'entrada')
    if (e.kind === 'package')
      expect(
        fields(e, 'kind manager script') &&
          r.runtime === 'node' &&
          managers.includes(e.manager) &&
          typeof e.script === 'string' &&
          scriptPattern.test(e.script),
        'script de pacote',
      )
    else if (e.kind === 'file')
      expect(
        fields(e, 'kind path') &&
          safeRelative(e.path) &&
          (r.runtime === 'node' ? /\.[cm]?js$/ : /\.py$/).test(e.path),
        'arquivo de entrada',
      )
    else
      expect(
        e.kind === 'module' &&
          fields(e, 'kind name target') &&
          r.runtime === 'python' &&
          typeof e.name === 'string' &&
          e.name.length <= 121 &&
          /^[a-z_]\w*(?:\.[a-z_]\w*)*$/i.test(e.name) &&
          (e.target === undefined ||
            (e.name === 'uvicorn' &&
              typeof e.target === 'string' &&
              e.target.length <= 180 &&
              /^[a-z_]\w*(?:\.[a-z_]\w*)*:[a-z_]\w*$/i.test(e.target))),
        'módulo Python',
      )
    if (r.port !== undefined) {
      const p = r.port
      expect(
        fields(p, 'mode value key') &&
          validPort(p.value) &&
          ((p.mode === 'fixed' && p.key === undefined) ||
            (p.mode === 'env' &&
              typeof p.key === 'string' &&
              /^(?:[A-Z][A-Z0-9_]{0,30}_)?PORT$/.test(p.key) &&
              !['DB_PORT', 'PGPORT'].includes(p.key)) ||
            (p.mode === 'arg' && p.key === '--port')),
        'porta ou parâmetro',
      )
    }
    expect(
      fields(r.health, 'type path') && ['process', 'tcp', 'http'].includes(r.health.type),
      'critério de saúde',
    )
    if (r.health.type === 'http')
      expect(
        typeof r.health.path === 'string' &&
          /^\/[a-z0-9_./-]{0,150}$/i.test(r.health.path) &&
          !r.health.path.startsWith('//'),
        'caminho HTTP',
      )
    else expect(r.health.path === undefined, 'caminho sem HTTP')
    if (r.health.type !== 'process') expect(!!r.port, 'porta de saúde')
    if (r.database !== undefined)
      expect(
        c.databases.some((d) => d.id === r.database && d.environment === r.environment),
        'alvo de banco incompatível',
      )
    if (r.aws !== undefined) expect(validId(r.aws), 'referência de perfil AWS')
    for (const id of r.compose)
      expect(
        c.resources.some((d) => d.id === id),
        'recurso ausente',
      )
    for (const id of r.needs)
      expect(
        c.recipes.some((d) => d.id === id && d.environment === r.environment),
        'receita dependente ausente ou ambiente incompatível',
      )
  }
  for (const r of c.recipes) order(c, r.id)
  return c
}
export function order(c: Config, id: string) {
  const visiting = new Set<string>(),
    seen = new Set<string>(),
    steps: Recipe[] = []
  function visit(name: string) {
    if (seen.has(name)) return
    if (visiting.has(name)) fail('cycle', 'Há um ciclo nas dependências.')
    const r = c.recipes.find((v) => v.id === name)
    if (!r) throw new DocaError('unknown_recipe', 'Receita não encontrada neste checkout.')
    visiting.add(name)
    r.needs.forEach(visit)
    visiting.delete(name)
    seen.add(name)
    steps.push(r)
  }
  visit(id)
  return steps
}

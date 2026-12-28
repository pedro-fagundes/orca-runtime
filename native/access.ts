import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Binding } from './control.ts'
export { impact } from './control.ts'
import { fields, idPattern, environments, type Config, type Recipe, type Environment } from './schema.ts'
import { DocaError, hash, keyFor, readJSON, statePath } from './storage.ts'

export type Slot = { profile: string; scope: 'aws' | 'database'; environment: Environment }
export type Policy = { mode: 'permanent' | 'local' | 'unknown'; until?: number }
export type Expected = { account: string; role: string; region: string }
export type Metadata = Slot & {
  project: string
  fingerprint: string
  version: string
  issued: number
  format: 'password' | 'aws'
  deadline: Policy['mode'] | 'provider'
  until?: number
  expected?: Expected
  identityAt?: number
}
export type Values = Record<string, string>
export type Provision = { metadata: Metadata; values: Values }
export type Impact = { id: string; recipe: string; direct: boolean }
export const relativeSlot = (s: Slot) => s.scope + '.' + s.environment + '.' + s.profile
export const accessDir = () => statePath('access')
export const accessFile = (project: string, s: Slot) =>
  join(accessDir(), hash(project + '|' + relativeSlot(s)) + '.json')
export function slots(config: Config): Slot[] {
  const out = new Map<string, Slot>()
  const add = (s: Slot) => out.set(relativeSlot(s), s)
  for (const r of config.recipes) {
    if (r.aws) add({ profile: r.aws, scope: 'aws', environment: r.environment })
    const db = config.databases.find((d) => d.id === r.database)
    if (db?.access) add({ profile: db.access, scope: 'database', environment: r.environment })
  }
  return [...out.values()]
}
export const validSlot = (s: Slot) =>
  !!s &&
  typeof s.profile === 'string' &&
  idPattern.test(s.profile) &&
  environments.includes(s.environment) &&
  ['aws', 'database'].includes(s.scope)
export const validExpected = (e?: Expected): e is Expected =>
  !!e &&
  fields(e, 'account role region') &&
  typeof e.account === 'string' &&
  /^\d{12}$/.test(e.account) &&
  typeof e.role === 'string' &&
  /^(?!.*\bprod(?:uction)?\b)[a-zA-Z0-9+=,.@_-]{1,64}$/i.test(e.role) &&
  typeof e.region === 'string' &&
  /^[a-z]{2}(?:-[a-z]+){1,2}-\d$/.test(e.region)
export const validTime = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000
export const validVersion = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(v)
export function assertMetadata(m: Metadata) {
  if (
    !fields(
      m,
      'project fingerprint version issued profile scope environment format deadline until expected identityAt',
    ) ||
    !validSlot(m) ||
    !validVersion(m.version) ||
    !validTime(m.issued) ||
    typeof m.project !== 'string' ||
    !/^[a-f0-9]{32}$/.test(m.project) ||
    typeof m.fingerprint !== 'string' ||
    !/^[a-f0-9]{64}$/.test(m.fingerprint) ||
    (m.format === 'aws'
      ? !validExpected(m.expected) || !validTime(m.identityAt)
      : m.format !== 'password' || m.scope !== 'database' || !!m.expected || !!m.identityAt) ||
    !['unknown', 'provider', 'local', 'permanent'].includes(m.deadline) ||
    (m.deadline === 'provider' && m.format !== 'aws') ||
    (['provider', 'local'].includes(m.deadline) ? !validTime(m.until) : m.until !== undefined)
  )
    throw new DocaError('invalid_access', 'Metadados do acesso inválidos. Revise o perfil.')
}
export function assertUsable(m: Metadata, now = Date.now()) {
  assertMetadata(m)
  if (m.deadline === 'unknown')
    throw new DocaError(
      'deadline_unknown',
      'Validade desconhecida. Início temporário bloqueado.',
      'Adote um limite local explícito ou use um prazo do provedor.',
    )
  if (m.until !== undefined && m.until <= now)
    throw new DocaError('expired', 'Acesso vencido.', 'Renove a versão e confirme uma nova partida.')
}
export async function currentAccess(project: string, s: Slot) {
  const m = await readJSON<Metadata>(accessFile(project, s))
  if (!m) return
  assertMetadata(m)
  if (m.project !== project || relativeSlot(m) !== relativeSlot(s))
    throw new DocaError('foreign_profile', 'Perfil de outro checkout ou escopo.')
  return m
}
function invalid(): never {
  throw new DocaError(
    'invalid_export',
    'Bloco de exportação inválido.',
    'Use apenas as variáveis do perfil, uma por linha, sem comandos, referências ou duplicatas.',
  )
}
export function parseBlock(block: string, format: Metadata['format']) {
  if (typeof block !== 'string' || !block.trim() || Buffer.byteLength(block) > 13000) invalid()
  const values: Values = {}
  let claimed: number | undefined
  for (const raw of block.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const pair = /^(?:export[ \t]+)?([A-Z_]+)=(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"']+))$/.exec(line)
    if (!pair) invalid()
    const name = pair[1],
      value = pair[2] ?? pair[3] ?? pair[4]
    if (!value || /[\x00-\x1f\x7f\p{Cf}\x60$;|&<>\\]/u.test(value) || Object.hasOwn(values, name)) invalid()
    if (format === 'aws' && name === 'AWS_CREDENTIAL_EXPIRATION') {
      if (
        claimed !== undefined ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
        !validTime(Date.parse(value))
      )
        invalid()
      claimed = Date.parse(value)
    } else {
      if (
        ![
          'AWS_ACCESS_KEY_ID',
          'AWS_SECRET_ACCESS_KEY',
          'AWS_SESSION_TOKEN',
          'DB_USER',
          'DB_PASSWORD',
        ].includes(name)
      )
        invalid()
      values[name] = value
    }
  }
  assertValues(values, format)
  return { values, claimed }
}
export function assertValues(v: Values, format: Metadata['format']) {
  if (
    !fields(
      v,
      format === 'aws' ? 'AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN' : 'DB_USER DB_PASSWORD',
    ) ||
    Object.values(v).some(
      (x) => typeof x !== 'string' || x.length === 0 || x.length > 10500 || /[\x00-\x1f\x7f]/.test(x),
    )
  )
    invalid()
  if (format === 'aws') {
    if (
      !/^[A-Z0-9]{16,64}$/.test(v.AWS_ACCESS_KEY_ID ?? '') ||
      !/^[\w/+=-]{20,128}$/.test(v.AWS_SECRET_ACCESS_KEY ?? '') ||
      (v.AWS_ACCESS_KEY_ID.startsWith('ASIA') && !v.AWS_SESSION_TOKEN) ||
      (v.AWS_SESSION_TOKEN && !/^[\w/+=.-]{8,10500}$/.test(v.AWS_SESSION_TOKEN))
    )
      invalid()
  } else if (!v.DB_PASSWORD || !v.DB_USER || v.DB_USER.length > 128 || v.DB_PASSWORD.length > 2048) invalid()
}
export function formMetadata(
  s: Slot,
  project: string,
  fingerprint: string,
  format: Metadata['format'],
  values: Values,
  policy: Policy,
  expected?: Expected,
  provider?: number,
  claimed?: number,
): Metadata {
  assertValues(values, format)
  if (
    !fields(policy, 'mode until') ||
    !['permanent', 'local', 'unknown'].includes(policy.mode) ||
    (policy.mode === 'local' ? !validTime(policy.until) : policy.until !== undefined)
  )
    throw new DocaError('invalid_deadline', 'Indique o limite local de forma explícita.')
  if (!provider && policy.mode === 'permanent' && (values.AWS_SESSION_TOKEN || claimed !== undefined))
    throw new DocaError('deadline_unknown', 'Um acesso temporário não pode ser marcado como permanente.')
  if (claimed !== undefined && policy.until !== undefined && policy.until > claimed)
    throw new DocaError('invalid_deadline', 'O limite adotado excede o prazo informado no bloco.')
  const now = Date.now()
  const m: Metadata = {
    profile: s.profile,
    scope: s.scope,
    environment: s.environment,
    project,
    fingerprint,
    format,
    version: randomUUID(),
    issued: now,
    deadline: provider !== undefined ? 'provider' : policy.mode,
    until: provider ?? policy.until,
    expected,
    identityAt: expected ? now : undefined,
  }
  assertMetadata(m)
  if (m.until !== undefined && m.until <= now)
    throw new DocaError('expired', 'O prazo já venceu. Importe um novo acesso.')
  return m
}

export const slotFor = (r: Recipe, scope: Slot['scope'], profile: string): Slot => ({
  environment: r.environment,
  profile,
  scope,
})
const unavailable = () =>
  new DocaError(
    'access_required',
    'Perfil protegido indisponível.',
    'Revise o acesso deste checkout em Acessos e ative a versão no cofre.',
  )
const cacheMs = 15 * 60 * 1000
type Cached = Provision & { unlockedUntil: number }
export class AccessCache {
  private pending = new Map<string, Cached>()
  private revoked = new Set<string>()
  sweep() {
    const now = Date.now()
    for (const [id, p] of this.pending)
      if (now >= p.unlockedUntil || this.expired(p.metadata)) this.pending.delete(id)
  }
  versions(project?: string) {
    this.sweep()
    return [...this.pending.values()]
      .filter((p) => !project || p.metadata.project === project)
      .map((p) => ({ version: p.metadata.version, until: p.unlockedUntil }))
  }
  remove(id: string) {
    if (!validVersion(id)) throw unavailable()
    this.pending.delete(id)
    this.revoked.add(id)
  }
  async provision(input: Provision) {
    if (!fields(input, 'metadata values')) throw unavailable()
    const { metadata: m, values } = input
    assertUsable(m)
    assertValues(values, m.format)
    if (this.revoked.has(m.version) || (m.deadline === 'permanent' && values.AWS_SESSION_TOKEN))
      throw unavailable()
    const saved = await currentAccess(m.project, m)
    if (!saved || JSON.stringify(saved) !== JSON.stringify(m)) throw unavailable()
    this.sweep()
    for (const [id, p] of this.pending)
      if (p.metadata.project === m.project && relativeSlot(p.metadata) === relativeSlot(m))
        this.pending.delete(id)
    this.pending.set(m.version, {
      metadata: m,
      values,
      unlockedUntil: Math.min(m.until ?? Infinity, Date.now() + cacheMs),
    })
  }
  isRevoked = (b: Binding) => this.revoked.has(b.version)
  expired = (b: Binding) => this.revoked.has(b.version) || (b.until !== undefined && Date.now() >= b.until)
  check = async (r: Recipe, db: string | undefined, root: string, fingerprint: string) => {
    const result: Binding[] = []
    const project = keyFor(root)
    this.sweep()
    for (const [scope, profile] of [
      ['aws', r.aws],
      ['database', db],
    ] as const) {
      if (!profile) continue
      const meta = await currentAccess(project, slotFor(r, scope, profile))
      if (!meta) throw unavailable()
      assertUsable(meta)
      if (meta.fingerprint !== fingerprint)
        throw new DocaError('conflict', 'A receita mudou. Autorize o acesso para a nova revisão.')
      if (!this.pending.has(meta.version)) throw unavailable()
      result.push({ scope, profile, version: meta.version, until: meta.until, deadline: meta.deadline })
    }
    return result
  }
  async materialize(bindings: Binding[]) {
    const env: Values = {}
    this.sweep()
    for (const b of bindings) {
      const item = this.pending.get(b.version)
      if (!item || this.expired(b)) throw unavailable()
      const { metadata: m, values } = item
      const active = await currentAccess(m.project, m)
      if (active?.version !== m.version || m.scope !== b.scope || m.profile !== b.profile) throw unavailable()
      assertUsable(m)
      if (m.format === 'password') Object.assign(env, values)
      else {
        const prefix = m.scope === 'database' ? 'DB_' : ''
        for (const [name, value] of Object.entries(values)) env[prefix + name] = value
        env[prefix + 'AWS_REGION'] = m.expected!.region
        env[prefix + 'AWS_DEFAULT_REGION'] = m.expected!.region
      }
    }
    return env
  }
}

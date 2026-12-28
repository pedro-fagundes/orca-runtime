import { type Provider, aws } from './aws.ts'
import { fields } from './schema.ts'
import { records, trusted } from './config.ts'
import { operationPattern } from './model.ts'
import { DocaError, atomic, encode, keyFor, publicError, revision, secureDir, textFile } from './storage.ts'
import { view, grant, withdraw } from './client.ts'
import {
  accessDir,
  accessFile,
  assertUsable,
  assertValues,
  currentAccess,
  formMetadata,
  parseBlock,
  relativeSlot,
  slots,
  validSlot,
  validExpected,
  validVersion,
  type Expected,
  type Metadata,
  type Slot,
  type Policy,
  type Values,
} from './access.ts'

export type Secrets = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}
export type VaultHost = {
  protection(): Promise<{ status: 'os-keyring' | 'unavailable' }>
  secrets: Secrets
}
export type AccessRequest = {
  id: string
  key: string
  action: 'list' | 'save' | 'unlock' | 'remove'
  slot?: Slot
  expectedVersion?: string
  format?: Metadata['format']
  policy?: Policy
  expected?: Expected
  block?: string
  ssoProfile?: string
  verifyAWS?: boolean
}
export type AccessInfo = { slot: Slot; metadata?: Metadata; activeUntil?: number; changed?: boolean }
export type AccessResult = { protected: boolean; profiles: AccessInfo[]; notice?: string }
const bad = () => new DocaError('invalid_params', 'Requisição de acesso inválida.')
const denied = () =>
  new DocaError(
    'vault_unavailable',
    'Cofre protegido pelo sistema indisponível.',
    'Revise a permissão de segredos e desbloqueie o cofre do sistema.',
  )
const conflict = () =>
  new DocaError('conflict', 'A versão do acesso mudou.', 'Atualize os perfis antes de continuar.')
const secretKey = (v: string) => 'doca.v1.' + v

export class Vault {
  constructor(
    private host: VaultHost,
    private provider: Provider = aws,
    private channel = { view, grant, withdraw },
  ) {}
  private async protected() {
    try {
      return (await this.host.protection())?.status === 'os-keyring'
    } catch {
      return false
    }
  }
  async dispatch(input: unknown, signal: AbortSignal) {
    const req = input as AccessRequest
    if (
      !fields(req, 'id key action slot expectedVersion format policy expected block ssoProfile verifyAWS') ||
      typeof req.id !== 'string' ||
      !operationPattern.test(req.id) ||
      typeof req.key !== 'string' ||
      !/^[a-f0-9]{32}$/.test(req.key) ||
      !['list', 'save', 'unlock', 'remove'].includes(req.action)
    )
      throw bad()
    try {
      const result = await this.execute(req, signal)
      return { id: req.id, ok: true, result }
    } catch (e) {
      return { id: req.id, ok: false, error: publicError(e) }
    }
  }
  private async execute(req: AccessRequest, signal: AbortSignal): Promise<AccessResult> {
    const project = (await records()).find((r) => keyFor(r.root) === req.key)
    if (!project) throw new DocaError('invalid_root', 'Cadastre o checkout antes de configurar os acessos.')
    const key = req.key
    const allowed = slots(project.config)
    const secure = await this.protected()
    const list = async (notice?: string): Promise<AccessResult> => {
      const supervisor = await this.channel.view()
      const profiles = await Promise.all(
        allowed.map(async (slot) => {
          const metadata = await currentAccess(key, slot)
          return {
            slot,
            metadata,
            changed: !!metadata && metadata.fingerprint !== project.fingerprint,
            activeUntil: supervisor.unlocked?.find((a) => a.version === metadata?.version)?.until,
          }
        }),
      )
      return { protected: secure, profiles, notice }
    }
    if (req.action === 'list') return list()
    if (!secure) throw denied()
    const s = req.slot
    if (
      !s ||
      !fields(s, 'profile scope environment') ||
      !validSlot(s) ||
      !allowed.some((t) => relativeSlot(t) === relativeSlot(s)) ||
      !(req.expectedVersion === 'absent' || validVersion(req.expectedVersion))
    )
      throw bad()
    await secureDir(accessDir())
    const file = accessFile(key, s)
    const before = await textFile(file)
    const prior = await currentAccess(key, s)
    if (
      (prior?.version ?? 'absent') !== req.expectedVersion ||
      before !== (prior ? encode(prior) : undefined)
    )
      throw conflict()
    const coffer = this.host.secrets
    signal.throwIfAborted()
    if (req.action === 'remove') {
      if (!prior) throw conflict()
      // Deauthorization terminates dependents even if the encrypted store then fails to delete the key.
      await this.channel.withdraw(prior.version)
      await atomic(file, undefined, revision(before))
      try {
        await coffer.delete(secretKey(prior.version))
      } catch {
        throw new DocaError(
          'delete_failed',
          'Autorização revogada. O cofre não confirmou a exclusão do valor protegido.',
          'Confira o cofre e as permissões do Orca.',
        )
      }
      return list('Versão revogada. O supervisor encerra os dependentes dessa versão.')
    }
    const checked = await trusted(project.root)
    if (checked.fingerprint !== project.fingerprint) throw conflict()
    const fingerprint = checked.fingerprint!
    const verify = async (values: Values, expected?: Expected) => {
      if (!validExpected(expected) || req.verifyAWS !== true)
        throw new DocaError(
          'validation_required',
          'Confirme a consulta de identidade com a AWS e o destino esperado.',
        )
      await this.provider.identity(values, expected, signal)
    }
    if (req.action === 'unlock') {
      if (!prior || prior.fingerprint !== fingerprint) throw conflict()
      assertUsable(prior)
      let values: Values
      try {
        const encrypted = await coffer.get(secretKey(prior.version))
        if (!encrypted) throw denied()
        values = JSON.parse(encrypted)
        assertValues(values, prior.format)
      } catch {
        throw denied()
      }
      if (prior.format === 'aws') await verify(values, prior.expected)
      signal.throwIfAborted()
      await this.channel.grant({ metadata: prior, values })
      return list('Versão ativada para novas partidas por até 15 minutos. Nada foi iniciado.')
    }
    if (
      !req.policy ||
      !req.format ||
      !['aws', 'password'].includes(req.format) ||
      (s.scope === 'aws' && req.format !== 'aws') ||
      (req.format === 'password' && (req.expected || req.ssoProfile || req.verifyAWS))
    )
      throw bad()
    let values: Values, claimed: number | undefined, providerDeadline: number | undefined
    if (req.ssoProfile !== undefined) {
      if (
        req.block !== undefined ||
        req.format !== 'aws' ||
        req.verifyAWS !== true ||
        !validExpected(req.expected) ||
        req.policy.mode !== 'unknown'
      )
        throw bad()
      const fromProvider = await this.provider.sso(req.ssoProfile, req.expected, signal)
      values = fromProvider.values
      providerDeadline = fromProvider.until
    } else {
      if (typeof req.block !== 'string') throw bad()
      const parsed = parseBlock(req.block, req.format)
      values = parsed.values
      claimed = parsed.claimed
    }
    const metadata = formMetadata(
      s,
      key,
      fingerprint,
      req.format,
      values,
      req.policy,
      req.expected,
      providerDeadline,
      claimed,
    )
    if (req.format === 'aws') {
      await verify(values, req.expected)
      metadata.identityAt = Date.now()
    }
    signal.throwIfAborted()
    if ((await trusted(project.root)).fingerprint !== fingerprint) throw conflict()
    if (metadata.deadline !== 'unknown') assertUsable(metadata)
    const ref = secretKey(metadata.version)
    try {
      await coffer.set(ref, JSON.stringify(values))
    } catch {
      throw denied()
    }
    try {
      signal.throwIfAborted()
      await atomic(file, encode(metadata), revision(before))
    } catch (e) {
      await coffer.delete(ref).catch(() => {})
      throw e
    }
    let notice =
      metadata.deadline === 'unknown'
        ? 'Versão guardada, bloqueada por validade desconhecida.'
        : 'Nova versão guardada e ativada por até 15 minutos. As execuções anteriores mantêm o prazo original.'
    if (metadata.deadline !== 'unknown') {
      try {
        await this.channel.grant({ metadata, values })
      } catch {
        notice =
          'Versão guardada no cofre. O supervisor não confirmou a ativação. Ative a versão antes de iniciar.'
      }
    }
    if (prior)
      try {
        await coffer.delete(secretKey(prior.version))
      } catch {
        notice += ' O cofre não confirmou a exclusão da versão anterior.'
      }
    return list(notice)
  }
}

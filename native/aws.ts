import { execFile } from 'node:child_process'
import { environment, program } from './tools.ts'
import { DocaError } from './storage.ts'
import { validExpected, validTime, assertValues, type Expected, type Values } from './access.ts'

export interface Provider {
  identity(values: Values, expected: Expected, signal: AbortSignal): Promise<void>
  sso(name: string, expected: Expected, signal: AbortSignal): Promise<{ values: Values; until: number }>
}
const unavailable = () =>
  new DocaError(
    'provider_unavailable',
    'Não foi possível confirmar a identidade com a AWS.',
    'Confira rede, região, sessão e AWS CLI v2. Uma falha de rede não confirma expiração.',
  )
const mismatch = () =>
  new DocaError(
    'identity',
    'Conta ou função AWS diferente da autorizada.',
    'Confira a conta, a região e o nome exato da função.',
  )
const badSSO = () =>
  new DocaError(
    'invalid_provider',
    'Use um perfil SSO nomeado e ativo.',
    'Selecione um perfil do IAM Identity Center com sso_session, conta e função correspondentes.',
  )
const expired = () =>
  new DocaError(
    'provider_expired',
    'A sessão expirou segundo a AWS.',
    'Renove a sessão e importe uma nova versão.',
  )
const rejectSecret = () =>
  new DocaError(
    'access_denied',
    'A AWS recusou a autenticação.',
    'Confirme as credenciais e a função antes de tentar novamente.',
  )
export function assertCaller(input: unknown, e: Expected) {
  const caller = input as { Account?: string; Arn?: string }
  if (!validExpected(e) || caller?.Account !== e.account || typeof caller.Arn !== 'string') throw mismatch()
  const arn =
    /^arn:aws(?:-us-gov|-cn)?:((?:iam)|(?:sts))::(\d{12}):(?:(?:assumed-role\/([^/]+)\/[^/]+)|(?:user\/(?:[^/]+\/)*([^/]+)))$/.exec(
      caller.Arn,
    )
  if (!arn || arn[2] !== e.account || (arn[1] === 'sts' ? arn[3] : arn[4]) !== e.role) throw mismatch()
}
function parse(out: string) {
  try {
    return JSON.parse(out)
  } catch {
    throw unavailable()
  }
}
export function fromSSO(response: unknown) {
  const v = response as {
    Version: number
    AccessKeyId: string
    SecretAccessKey: string
    SessionToken: string
    Expiration: string
  }
  if (
    v?.Version !== 1 ||
    typeof v.Expiration !== 'string' ||
    !v.SessionToken ||
    !/(?:Z|[+-]\d\d:\d\d)$/.test(v.Expiration)
  )
    throw badSSO()
  const values: Values = {
    AWS_ACCESS_KEY_ID: v.AccessKeyId,
    AWS_SECRET_ACCESS_KEY: v.SecretAccessKey,
    AWS_SESSION_TOKEN: v.SessionToken,
  }
  assertValues(values, 'aws')
  const until = Date.parse(v.Expiration)
  if (!validTime(until)) throw badSSO()
  if (until <= Date.now()) throw expired()
  return { values, until }
}
async function run(args: string[], extra: Values, signal: AbortSignal, readOption = false): Promise<string> {
  const exe = await program('aws')
  if (!exe)
    throw new DocaError(
      'missing_aws',
      'AWS CLI indisponível.',
      'Instale a AWS CLI v2 para a verificação solicitada.',
    )
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      [...args, '--no-cli-pager'],
      {
        signal,
        shell: false,
        cwd: '/',
        encoding: 'utf8',
        timeout: 7500,
        maxBuffer: 64000,
        env: {
          ...environment(),
          AWS_CLI_AUTO_PROMPT: 'off',
          AWS_MAX_ATTEMPTS: '1',
          AWS_EC2_METADATA_DISABLED: 'true',
          AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true',
          AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
          ...extra,
        },
      },
      (err, stdout, stderr) => {
        if (signal.aborted) return reject(new DocaError('cancelled', 'Verificação cancelada.'))
        if (err) {
          if (readOption && err.code === 1 && !stderr.trim()) return resolve('')
          if (/ExpiredToken|RequestExpired|Token has expired/i.test(stderr)) return reject(expired())
          if (
            /InvalidClientTokenId|SignatureDoesNotMatch|UnrecognizedClientException|AccessDenied/i.test(
              stderr,
            )
          )
            return reject(rejectSecret())
          return reject(unavailable())
        }
        resolve(stdout.trim())
      },
    )
  })
}
export const aws: Provider = {
  async identity(values, expected, signal) {
    if (!validExpected(expected)) throw mismatch()
    assertValues(values, 'aws')
    const result = await run(
      ['sts', 'get-caller-identity', '--output', 'json', '--region', expected.region],
      { AWS_CONFIG_FILE: '/dev/null', ...values },
      signal,
    )
    // GetCallerIdentity proves the caller, never a deadline.
    assertCaller(parse(result), expected)
  },
  async sso(name, expected, signal) {
    if (
      !validExpected(expected) ||
      typeof name !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name) ||
      name.toLowerCase() === 'default'
    )
      throw badSSO()
    const read = (key: string) => run(['configure', 'get', key, '--profile', name], {}, signal, true)
    if (!(await read('sso_session')) || (await read('sso_account_id')) !== expected.account) throw badSSO()
    const base = await read('sso_role_name')
    if (!base || !(expected.role === base || expected.role.startsWith('AWSReservedSSO_' + base + '_')))
      throw badSSO()
    // Only explicit Identity Center profiles are eligible, never a chained or shell credential source.
    for (const k of [
      'credential_process',
      'role_arn',
      'source_profile',
      'credential_source',
      'web_identity_token_file',
    ])
      if (await read(k)) throw badSSO()
    return fromSSO(
      parse(
        await run(
          [
            'configure',
            'export-credentials',
            '--format',
            'process',
            '--profile',
            name,
            '--region',
            expected.region,
          ],
          {},
          signal,
        ),
      ),
    )
  },
}

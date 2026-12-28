import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  parseBlock,
  formMetadata,
  assertUsable,
  impact,
  validExpected,
  AccessCache,
} from '../worker/access.js'
import { assertCaller, fromSSO } from '../worker/aws.js'
const project = 'a'.repeat(32),
  fingerprint = 'b'.repeat(64)
const expected = { account: '0'.repeat(12), role: 'read-only', region: 'us-east-1' }
const slot = { profile: 'limited', scope: 'aws', environment: 'test' }
const values = {
  AWS_ACCESS_KEY_ID: 'Z'.repeat(20),
  AWS_SECRET_ACCESS_KEY: randomBytes(20).toString('hex'),
  AWS_SESSION_TOKEN: randomBytes(45).toString('base64'),
}
const block = Object.entries(values)
  .map(([k, v]) => 'export ' + k + '="' + v + '"')
  .join('\r\n')
test('A entrada é texto. Funções, referências e comandos não chegam ao shell nem aos erros', () => {
  const password = randomBytes(25).toString('hex')
  const ok = 'DB_USER=test\nexport DB_PASSWORD=' + password
  assert.equal(parseBlock(ok, 'password').values.DB_PASSWORD, password)
  assert.deepEqual(parseBlock(block, 'aws').values, values)
  for (const suffix of [
    ' && true',
    '; true',
    '\nDB_USER=again',
    '\nunset PATH',
    '\nPATH=/',
    '$(true)',
    '\nAWS_SESSION_TOKEN=value',
    '\n# include',
    '\u0000',
    '\n\n\`true\`',
    '|true',
  ]) {
    assert.throws(
      () => parseBlock(ok + suffix, 'password'),
      (e) => e.code === 'invalid_export' && !e.message.includes(password),
    )
  }
  assert.throws(() => parseBlock(block, 'password'))
  assert.throws(() => parseBlock(ok, 'aws'))
})
test('Somente o prazo do provedor é classificado como tal. Identidade não estende a validade', () => {
  const until = Date.now() + 60000
  const parsed = parseBlock(block + '\nAWS_CREDENTIAL_EXPIRATION=' + new Date(until).toISOString(), 'aws')
  const make = (policy, provider) =>
    formMetadata(slot, project, fingerprint, 'aws', values, policy, expected, provider, parsed.claimed)
  const unknown = make({ mode: 'unknown' })
  assert.equal(unknown.deadline, 'unknown')
  assert.throws(() => assertUsable(unknown), { code: 'deadline_unknown' })
  assert.throws(() => make({ mode: 'permanent' }), { code: 'deadline_unknown' })
  assert.throws(() => make({ mode: 'local', until: until + 5 }), { code: 'invalid_deadline' })
  const local = make({ mode: 'local', until })
  assert.equal(local.deadline, 'local')
  assertUsable(local, until - 1)
  assert.throws(() => assertUsable(local, until), { code: 'expired' })
  const response = {
    Version: 1,
    AccessKeyId: values.AWS_ACCESS_KEY_ID,
    SecretAccessKey: values.AWS_SECRET_ACCESS_KEY,
    SessionToken: values.AWS_SESSION_TOKEN,
    Expiration: new Date(until).toISOString(),
  }
  const sso = make({ mode: 'unknown' }, fromSSO(response).until)
  assert.equal(sso.deadline, 'provider')
  assert.notEqual(sso.version, local.version)
  assert.throws(() => fromSSO({ ...response, Expiration: undefined }), { code: 'invalid_provider' })
  assert.throws(() => fromSSO({ ...response, Expiration: new Date(1).toISOString() }), {
    code: 'provider_expired',
  })
  const password = formMetadata(
    { ...slot, scope: 'database' },
    project,
    fingerprint,
    'password',
    { DB_USER: 'test', DB_PASSWORD: randomBytes(5).toString('hex') },
    { mode: 'permanent' },
  )
  assertUsable(password, until + 1)
  assert.equal(password.until, undefined)
})
test('Verificar conta e função integralmente e bloquear substituição de escopo', () => {
  const caller = {
    Account: expected.account,
    Arn: ['arn:aws:sts:', expected.account, 'assumed-role/' + expected.role + '/client'].join(':'),
  }
  assertCaller(caller, expected)
  assert.throws(() => assertCaller(caller, { ...expected, account: '1'.repeat(12) }), { code: 'identity' })
  assert.throws(() => assertCaller(caller, { ...expected, role: 'read' }), { code: 'identity' })
  assert.throws(() => assertCaller({ ...caller, Arn: 'wrong' }, expected))
  assert.ok(!validExpected({ ...expected, role: 'production' }))
  assert.throws(() =>
    formMetadata(
      slot,
      project,
      fingerprint,
      'password',
      { DB_USER: 'test', DB_PASSWORD: 'unit' },
      { mode: 'permanent' },
    ),
  )
})
test('Impacto transitivo sem duplicidade, revogação pontual e prazos independentes', () => {
  const a = formMetadata(
    slot,
    project,
    fingerprint,
    'aws',
    values,
    { mode: 'local', until: Date.now() + 10000 },
    expected,
  )
  const b = formMetadata(
    slot,
    project,
    fingerprint,
    'aws',
    values,
    { mode: 'local', until: Date.now() + 20000 },
    expected,
  )
  const run = (id, dependencies, profiles = [], status = 'ready') => ({
    id,
    recipe: id,
    dependencies,
    profiles,
    status,
  })
  const list = [
    run('app', ['api', 'proxy']),
    run('proxy', ['api']),
    run('api', [], [a]),
    run('other', [], [b]),
    run('history', [], [a], 'stopped'),
  ]
  assert.deepEqual(
    impact(list, a.version).map((x) => [x.id, x.direct]),
    [
      ['app', false],
      ['proxy', false],
      ['api', true],
    ],
  )
  const c = new AccessCache()
  c.remove(a.version)
  assert.ok(c.expired(a))
  assert.ok(!c.expired(b))
})

import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { checkVersion, metadata } from '../scripts/versions.mjs'
import { version } from '../native/model.ts'

test('Versões do manifesto, pacote, lockfile e modelo são idênticas', () => {
  assert.equal(metadata().current, version)
})

test('Uma publicação nunca reutiliza uma versão e compara números em ordem semântica', () => {
  const tags = ['v0.4.9', 'v0.2.0', 'independente']
  assert.equal(checkVersion('0.4.10', tags), 'v0.4.10')
  assert.throws(() => checkVersion('0.4.9', tags), /v0\.4\.9/)
  assert.throws(() => checkVersion('0.4.8', tags), /v0\.4\.9/)
  assert.throws(() => checkVersion('0.4.10', [...tags, '0.4.10']), /0\.4\.10/)
  assert.throws(() => checkVersion('0.4.10', ['v0.4.10+build']), /0\.4\.10/)
})

test('Prévia local é explícita, crescente e não pode ser a versão publicada', () => {
  const tags = ['v0.4.0']
  assert.equal(checkVersion('0.4.1-dev.1', tags, true), 'v0.4.1-dev.1')
  assert.equal(checkVersion('0.4.1', ['0.4.1-dev.2'], true), 'v0.4.1')
  assert.throws(() => checkVersion('0.4.1-dev.1', ['0.4.1-dev.2'], true))
  assert.throws(() => checkVersion('0.4.0-dev.3', tags, true))
  for (const value of ['v0.4.1', '0.4.01', '0.4.1+git', '0.4.1-dev.1', '0.4.1-dev.0', '0.4.1-rc.1', '']) {
    assert.throws(() => checkVersion(value, tags))
  }
})

test('Publicação exige main integrada e verifica até tags ausentes da cópia local', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'doca-versions-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const dest = join(base, 'source')
  const origin = join(base, 'origin')
  const env = {
    ...process.env,
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key]
  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const release = (...args) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../scripts/release.mjs', import.meta.url)), ...args],
      { cwd: dest, env, encoding: 'utf8' },
    )
  git(base, 'init', '-b', 'main', dest)
  git(base, 'init', '--bare', '-b', 'main', origin)
  git(dest, 'config', 'user.name', 'Doca')
  git(dest, 'config', 'user.email', 'test@example.invalid')
  git(dest, 'remote', 'add', 'origin', origin)
  const pkg = { version: '1.0.0' }
  mkdirSync(join(dest, 'native'))
  for (const path of ['package.json', 'orca-plugin.json'])
    writeFileSync(join(dest, path), JSON.stringify(pkg))
  writeFileSync(join(dest, 'package-lock.json'), JSON.stringify({ ...pkg, packages: { '': pkg } }))
  writeFileSync(join(dest, 'native', 'model.ts'), "export const version = '1.0.0'\n")
  git(dest, 'add', '.')
  git(dest, 'commit', '-m', 'first')
  git(dest, 'push', 'origin', 'main')
  git(origin, 'tag', 'v1.0.0')
  assert.equal(git(dest, 'tag', '--list'), '')
  assert.match(release('tag').stderr, /maior que v1\.0\.0/)
  assert.equal(release('set', '1.0.1-dev.1').status, 0)
  assert.notEqual(release('tag').status, 0)
  assert.equal(release('set', '1.0.1').status, 0)
  assert.match(release('tag').stderr, /limpo/)
  git(dest, 'commit', '-am', 'second')
  assert.match(release('tag').stderr, /integrado/)
  git(dest, 'push', 'origin', 'main')
  assert.equal(release('tag').status, 0)
  const annotated = git(dest, 'rev-parse', 'v1.0.1')
  assert.equal(git(dest, 'rev-parse', 'v1.0.1^{}'), git(origin, 'rev-parse', 'main'))
  assert.notEqual(release('tag').status, 0)
  assert.equal(git(dest, 'rev-parse', 'v1.0.1'), annotated)
})

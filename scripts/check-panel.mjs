import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { version } from '../worker/model.js'
import activate from '../worker/index.js'
const read = (p) => readFileSync(p, 'utf8')
const json = (p) => JSON.parse(read(p))
const m = json('orca-plugin.json')
assert.equal(m.version, version)
assert.equal(json('package.json').version, version)
assert.equal(json('package-lock.json').packages[''].version, version)
assert.equal(json('package-lock.json').version, version)
assert.equal(m.manifestVersion, 2)
assert.equal(m.id, 'runtime')
assert.equal(m.name, 'Doca')
assert.equal(m.publisher, undefined)
assert.equal(m.execution, 'trusted-worker')
assert.equal(m.main, 'worker/index.js')
assert.equal(typeof activate, 'function')
assert.deepEqual(m.capabilities, [
  { kind: 'workspace:read' },
  { kind: 'agent:read' },
  { kind: 'secrets:own' },
])
assert.equal(m.engines.orca, '>=1.4.315')
assert.equal(m.license, 'MIT')
assert.match(read('LICENSE'), /MIT License/)
assert.deepEqual(m.contributes.panels, [
  {
    id: 'runtime',
    title: 'Doca',
    icon: 'activity',
    entry: 'panel/index.html',
    ui: 'html',
    whenHidden: 'keep',
  },
])
const html = read('panel/index.html')
assert.ok(Buffer.byteLength(html) < 10 * 1024 * 1024)
assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+rel=["']stylesheet["']|<iframe\b|<base\b/i)
assert.match(html, /<style>[\s\S]+?<\/style>/)
assert.match(html, /inventory\.read/)
assert.match(html, /workspace\.readContext/)
assert.match(html, /doca\.operation/)
assert.match(html, /doca\.access/)
assert.match(read('worker/index.js'), /secrets\.protection/)
assert.match(read('worker/vault.js'), /os-keyring/)
assert.doesNotMatch(html, /secrets\.(get|set|delete)\b/)
assert.match(read('worker/cli.js'), /^#!\/usr\/bin\/env node/)
assert.match(read('worker/supervisor.js'), /createServer/)
assert.match(read('worker/guard.js'), /disconnect/)
assert.doesNotMatch(html, /node:child_process|node:fs|node:net|node:crypto/)
assert.ok(html.includes(JSON.stringify(version)), 'Versão do painel diferente da versão do worker')
const scripts = [...html.matchAll(/<script type="module">([\s\S]+?)<\/script>/g)]
assert.equal(scripts.length, 1)
const script = scripts[0][1]
assert.doesNotMatch(script, /\beval\(|\bnew Function\(|\bimport\(|\bfetch\(|\bXMLHttpRequest\b/)
const syntax = spawnSync(process.execPath, ['--input-type=module', '--check'], {
  input: script,
  encoding: 'utf8',
})
assert.equal(syntax.status, 0, syntax.error?.message ?? syntax.stderr.slice(0, 300))
assert.ok(read('panel/THIRD_PARTY.md').includes('react'))
const targets = readdirSync('worker').sort()
assert.deepEqual(
  targets,
  readdirSync('native')
    .filter((f) => f.endsWith('.ts'))
    .map((f) => f.replace(/\.ts$/, '.js'))
    .sort(),
)
for (const file of ['panel/index.html', ...targets.map((f) => 'worker/' + f)]) {
  const content = read(file)
  assert.ok(
    !/MockRuntimeBridge|fixtures\(|Demonstração|Mac simulado|Dia normal|42810|43570|Aurora|Boreal|\/Users\/[^/]+\/|\.test\.mjs/.test(
      content,
    ),
    'Artefato indevido em ' + file,
  )
  if (file.endsWith('.js')) {
    assert.equal(spawnSync(process.execPath, ['--check', file]).status, 0)
    for (const [, dep] of content.matchAll(/(?:from |import\()['"]([^'"]+)['"]/g))
      assert.ok(
        dep.startsWith('node:') || (dep.startsWith('./') && targets.includes(dep.slice(2))),
        'Módulo não empacotado',
      )
  }
}
console.log('Doca ' + version + ' • HTML isolado e ' + targets.length + ' módulos ESM verificados.')

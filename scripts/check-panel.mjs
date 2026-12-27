// Local checks supplement the official Orca CLI validation and the on-device rendering test.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const read = (path) => readFileSync(path, 'utf8')
const json = (path) => JSON.parse(read(path))
const m = json('orca-plugin.json')
assert.equal(m.version, json('package.json').version)
assert.equal(m.manifestVersion, 2)
assert.equal(m.id, 'runtime')
assert.equal(m.execution, 'sandboxed-ui')
assert.equal(m.publisher, undefined)
assert.equal(m.main, undefined)
assert.deepEqual(m.capabilities, [])
assert.equal(m.contributes.panels.length, 1)
const panel = m.contributes.panels[0]
assert.equal(panel.ui, 'html')
assert.equal(panel.entry, 'panel/index.html')
assert.equal(panel.whenHidden, 'keep')
assert.equal(m.engines.orca, '>=1.4.291')
assert.equal(m.license, 'MIT')
assert.match(read('LICENSE'), /MIT License/)
const html = read(panel.entry)
assert.ok(Buffer.byteLength(html) <= 10 * 1024 * 1024)
assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+rel=["']stylesheet["']|<iframe\b|<base\b/i)
assert.match(html, /<style>[\s\S]+?<\/style>/)
assert.match(html, /Demonstração/)
assert.match(html, /Mac simulado/)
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
console.log('Painel autocontido verificado. Execute orca plugin validate . no Mac.')

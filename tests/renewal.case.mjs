import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { preview, apply } from '../worker/config.js'
import { Engine } from '../worker/engine.js'
import { managedGroup, ps } from '../worker/processes.js'
import { DocaError } from '../worker/storage.js'

const root = process.cwd()
assert.match(homedir(), /^\/private\/tmp\/doca-supervisor-[\w-]+$/)
assert.equal(root, join(homedir(), 'checkout'))
await writeFile(join(root, 'work.mjs'), 'setInterval(()=>{},1000)')
const recipe = (id, needs = [], aws) => ({
  id,
  needs,
  aws,
  dir: '.',
  runtime: 'node',
  environment: 'test',
  compose: [],
  entry: { kind: 'file', path: 'work.mjs' },
  health: { type: 'process' },
})
const config = {
  version: 1,
  recipes: [recipe('backend', [], 'primary'), recipe('mid', ['backend']), recipe('top', ['mid'])],
  resources: [],
  databases: [],
}
const diff = await preview(root, config)
await apply(root, config, diff.revision, diff.confirm)
let version = randomUUID()
const engine = new Engine({
  check: async (r) => (r.aws ? [{ profile: r.aws, version, scope: 'aws', deadline: 'permanent' }] : []),
  expired: () => false,
  materialize: async (bindings) => {
    if (bindings.some((b) => b.version !== version))
      throw new DocaError('access_required', 'Versão anterior.')
    return {}
  },
})
const prepare = async (runId) => {
  const input = { root, origin: 'agent', owner: 'test', request: randomUUID(), recipe: 'top', runId }
  const { plan } = await engine.execute({ ...input, op: 'plan' })
  return {
    plan,
    start: () => engine.execute({ ...input, op: runId ? 'restart' : 'start', confirm: plan.confirm }),
  }
}
const parents = []
try {
  const { run } = await (await prepare()).start()
  const original = engine.view().runs.map((r) => r.identity)
  assert.equal(original.length, 3)
  for (const parent of original) {
    const group = await managedGroup(parent.group)
    assert.ok(group.size >= 2)
    assert.ok([...group.values()].every((row) => row.group === parent.group))
    assert.ok(original.filter((p) => group.has(p.pid)).length === 1)
  }
  parents.push(...original)
  const stale = await prepare(run.id)
  const simultaneous = await prepare()
  assert.equal(stale.plan.steps.filter((s) => s.reuse).length, 2)
  version = randomUUID()
  await assert.rejects(stale.start(), { code: 'access_required' })
  await assert.rejects(simultaneous.start(), { code: 'access_required' })
  const table = await ps()
  for (const parent of original) assert.equal(table.get(parent.pid)?.started, parent.started)
  assert.ok(engine.view().runs.every((r) => r.status === 'ready'))
  const current = await prepare()
  assert.equal(current.plan.steps.filter((s) => s.reuse).length, 0)
  const { run: next } = await current.start()
  const all = engine.view().runs
  assert.equal(all.length, 6)
  parents.push(...all.slice(3).map((r) => r.identity))
  const middle = all.find((r) => r.id === next.dependencies[0])
  assert.notEqual(middle.id, run.dependencies[0])
  assert.equal(all.find((r) => r.id === middle.dependencies[0]).profiles[0].version, version)
  await engine.execute({
    op: 'stop',
    root,
    origin: 'agent',
    owner: 'test',
    request: randomUUID(),
    runId: run.id,
  })
  assert.ok(all.slice(0, 3).every((r) => r.status === 'stopped'))
  assert.ok(all.slice(3).every((r) => r.status === 'ready'))
} finally {
  await engine.shutdown()
}
const remaining = [...(await ps()).values()]
assert.ok(!remaining.some((row) => parents.some((p) => row.group === p.group)))

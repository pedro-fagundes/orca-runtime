import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configs,
  resetConfigs,
  saveConfig,
  filesFor,
  recipeOptions,
  toStart,
  proposal,
  promptFor,
} from '../src/agent-config.ts'
import { fixtures } from '../src/fixtures.ts'
import { MockRuntimeBridge } from '../src/bridge.ts'
import { priority, affectedBy, needsRenewal } from '../src/leases.ts'

test('Cada raiz mantém revisões próprias e a revisão obsoleta é rejeitada', () => {
  resetConfigs()
  const s = fixtures()
  for (const w of s.worktrees) {
    const recipes = recipeOptions(s, w),
      plan = proposal(s, w)
    assert.ok(recipes.length)
    assert.equal(saveConfig(w, plan, recipes, 0), true)
    assert.equal(saveConfig(w, plan, recipes, 0), false)
    assert.equal(configs.getState()[w.id].revision, 1)
    const json = JSON.parse(configs.getState()[w.id].files['.orca/runtime.json'])
    assert.equal(json.defaults.recipe, plan.primary)
    assert.ok(json.recipes.every((r) => r.cwd === '.' && r.executable))
    assert.ok(json.recipes.every((r) => r.id !== 'web' || r.dependencies.includes('api')))
  }
  assert.equal(Object.keys(configs.getState()).length, s.worktrees.length)
  resetConfigs()
  assert.deepEqual(configs.getState(), {})
})
test('Configuração remota contém referências separadas e nenhuma variável de sessão', () => {
  const s = fixtures()
  const w = s.worktrees[1],
    options = recipeOptions(s, w)
  const plan = { ...proposal(s, w), env: 'Develop remoto', db: 'remote', aws: 'full', database: 'db' }
  const files = filesFor(w, plan, options),
    prompt = promptFor(w, files)
  assert.deepEqual(JSON.parse(files['.orca/runtime.json']).profiles, { aws: 'full', database: 'db' })
  assert.doesNotMatch(prompt, /AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|<EXEMPLO>/)
  assert.equal(saveConfig(w, { ...plan, primary: 'web', recipes: ['web'] }, options, 0), false)
})
test('A execução por agente respeita portas ocupadas e preserva a origem IA', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 27, 17, 0) })
  const b = new MockRuntimeBridge(false),
    s = b.store.getState(),
    w = s.worktrees[0]
  const input = toStart(
    w,
    proposal(s, w),
    recipeOptions(s, w)[0],
    b.listPorts().map((p) => p.port),
  )
  assert.equal(input.port, 3002)
  const res = b.startRecipe(input)
  assert.ok(res.ok)
  t.mock.timers.tick(800)
  t.mock.timers.tick(1000)
  const r = b.listExecutions().find((r) => r.id === res.id)
  assert.equal(r.origin, 'IA')
  assert.equal(r.state, 'Pronto')
  assert.equal(r.managed, true)
  assert.equal(b.listPorts().find((p) => p.port === 3000).ownerId, 'local')
  b.dispose()
})
test('A lista de impacto inclui a Web transitiva e preserva a execução apenas AWS', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 27, 17, 0) })
  const b = new MockRuntimeBridge(false)
  b.reset('Acessos separados')
  const current = () => b.store.getState()
  const get = (id) => current().runs.find((r) => r.id === id)
  const lease = priority(current(), get('web'))
  assert.equal(lease.profile, 'db')
  assert.deepEqual(
    affectedBy(current(), lease).map((r) => r.id),
    ['remote', 'web'],
  )
  assert.equal(priority(current(), get('aws-jobs')).profile, 'full')
  b.expire('db')
  t.mock.timers.tick(1000)
  assert.equal(needsRenewal(current(), get('web')).id, 'db')
  assert.equal(get('aws-jobs').state, 'Pronto')
  b.updateCredentialReference('db', { expires: current().now + 20 * 60000 })
  assert.equal(needsRenewal(current(), get('web')), undefined)
  assert.equal(get('remote').state, 'Aguardando credencial')
  b.dispose()
})

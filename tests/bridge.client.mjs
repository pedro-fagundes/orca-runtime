import test from 'node:test'
import assert from 'node:assert/strict'
import { createBridge, currentWorkspace } from '../src/bridge.ts'
import { migrate } from '../src/preferences.ts'
import { version } from '../native/model.ts'
const snapshot = (revision) => ({
  workspaces: [],
  groups: [],
  docker: { containers: [] },
  warnings: [],
  version,
  revision,
  at: Date.now(),
  epoch: 'epoch-0001',
})
test('Uma resposta atrasada não apaga a última, mesmo após novo worker', async () => {
  const promises = []
  const b = createBridge({
    plugin: { request: (_, v) => new Promise((r) => promises.push((data) => r({ op: v.op, data }))) },
  })
  const first = b.update()
  const second = b.update(true)
  promises[1](snapshot(3))
  await second
  promises[0](snapshot(2))
  await first
  assert.equal(b.store.getState().data.revision, 3)
  const third = b.update()
  promises[2]({ ...snapshot(1), epoch: 'epoch-0002' })
  await third
  assert.equal(b.store.getState().data.revision, 1)
})
test('Sem worker, permissão negada, falha e vazio legítimo são distinguíveis', async () => {
  const missing = createBridge(undefined)
  await missing.update()
  assert.match(missing.store.getState().error.title, /Worker/)
  let failure
  const b = createBridge({
    plugin: {
      request: async (_, v) => {
        if (failure) throw { code: failure }
        return { op: v.op, data: snapshot(1) }
      },
    },
  })
  await b.update()
  assert.equal(b.store.getState().data.groups.length, 0)
  failure = 'action_failed'
  await b.update()
  assert.ok(b.store.getState().data && b.store.getState().error)
  failure = 'consent_required'
  await b.update()
  assert.equal(b.store.getState().data, undefined)
  assert.ok(b.store.getState().error.access)
})
test('As janelas não compartilham seleção e títulos não criam vínculos', () => {
  const a = createBridge(),
    b = createBridge()
  a.store.setState({ scope: 'unlinked' })
  assert.equal(b.store.getState().scope, 'workspace')
  const data = {
    workspaces: [
      { id: 'one', name: 'same', terminals: ['t'] },
      { id: 'two', name: 'same', terminals: ['s'] },
    ],
  }
  assert.equal(currentWorkspace(data, { workspaceId: 'two', terminals: [] }).id, 'two')
  assert.equal(currentWorkspace(data, { workspaceId: 'same', terminals: [] }), undefined)
})
test('Contexto sem ID requer terminais locais inequívocos. Um ID explícito nunca é substituído', () => {
  const a = { id: 'alpha', local: true, terminals: ['a', 'b'] },
    b = { id: 'beta', local: true, terminals: ['c'] },
    remote = { id: 'remote', local: false, terminals: ['r'] }
  const data = { workspaces: [a, b, remote] }
  const context = (...ids) => ({ terminals: ids.map((id) => ({ id })) })
  assert.equal(currentWorkspace(data, context('a', 'b')), a)
  assert.equal(currentWorkspace(data, context('c')), b)
  for (const ctx of [
    null,
    context(),
    context('a', 'c'),
    context(''),
    context('no-match'),
    context('r'),
    { ...context('a'), workspaceId: 'removed' },
  ])
    assert.equal(currentWorkspace(data, ctx), undefined)
  b.terminals.push('a')
  assert.equal(currentWorkspace(data, context('a', 'b')), undefined)
  assert.equal(currentWorkspace({ workspaces: [a, a] }, { ...context('b'), workspaceId: 'alpha' }), undefined)
})
test('Só migra as quatro preferências conhecidas do plugin', () => {
  const store = new Map([
    ['orca.demo.theme', '"light"'],
    ['orca.demo.filters', '{}'],
    ['orca.demo.columns', '["Serviço","inexistente"]'],
    ['orca.demo.collapse', 'true'],
    ['orca.demo.unrelated', '1'],
    ['another', '2'],
  ])
  migrate({
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  })
  assert.deepEqual(
    [...store],
    [
      ['orca.demo.unrelated', '1'],
      ['another', '2'],
      ['doca.theme', '"light"'],
      ['doca.collapse', 'true'],
      ['doca.columns', '["Serviço"]'],
    ],
  )
})

test('A recusa de contexto apaga dados e bloqueia inclusive respostas antigas até o acesso voltar', async () => {
  let allowed = true,
    finish,
    calls = 0
  const bridge = createBridge({
    host: {
      call: async () => {
        if (!allowed) throw { code: 'capability_denied' }
        return { workspaceId: 'a', terminals: [] }
      },
    },
    plugin: {
      request: (_, input) => {
        calls++
        if (calls === 2)
          return new Promise((resolve) => {
            finish = () => resolve({ op: input.op, data: snapshot(2) })
          })
        return Promise.resolve({ op: input.op, data: snapshot(calls) })
      },
    },
  })
  await bridge.readContext()
  await bridge.update()
  assert.equal(bridge.store.getState().data.revision, 1)
  const second = bridge.update(true)
  allowed = false
  await bridge.readContext()
  assert.equal(bridge.store.getState().context, null)
  assert.equal(bridge.store.getState().data, undefined)
  assert.ok(bridge.store.getState().contextIssue.access)
  finish()
  await second
  await bridge.update(true)
  assert.equal(bridge.store.getState().data, undefined)
  assert.equal(calls, 2)
  allowed = true
  await bridge.readContext()
  assert.equal(bridge.store.getState().data.revision, 3)
  assert.equal(bridge.store.getState().contextIssue, undefined)
})

test('Troca de versão limpa controles e dados até nova coleta compatível', async () => {
  let received = version
  const bridge = createBridge({
    plugin: {
      request: async (_, input) => ({ op: input.op, data: { ...snapshot(3), version: received } }),
    },
  })
  await bridge.update()
  assert.ok(bridge.store.getState().data)
  received = '0.0.1-dev.2'
  await bridge.update()
  const mismatch = bridge.store.getState()
  assert.equal(mismatch.error.mismatch, received)
  assert.ok(mismatch.error.detail.includes(version) && mismatch.error.detail.includes(received))
  assert.equal(mismatch.data, undefined)
  received = version
  await bridge.update()
  assert.ok(bridge.store.getState().data)
  assert.equal(bridge.store.getState().error, undefined)
  received = 'texto arbitrário'
  await bridge.update()
  assert.equal(bridge.store.getState().data, undefined)
  assert.ok(!JSON.stringify(bridge.store.getState().error).includes(received))
})

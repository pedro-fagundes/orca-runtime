import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function assertWire(value) {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) assertWire(item)
    return
  }
  assert.ok(
    value === null || ['boolean', 'string'].includes(typeof value) || Number.isFinite(value),
    'O Orca recusa valores fora do JSON antes de serializar a resposta',
  )
}

test('O handler entrega JSON estrito ao Orca antes de qualquer serialização pelo host', async (t) => {
  const parent = await realpath(tmpdir())
  const home = await mkdtemp(join(parent, 'doca-wire-'))
  const prev = process.env.HOME
  t.after(async () => {
    if (prev === undefined) delete process.env.HOME
    else process.env.HOME = prev
    await rm(home, { recursive: true, force: true })
  })
  process.env.HOME = home
  const { default: activate, deactivate } = await import('../worker/index.js')
  const handlers = new Map()
  activate({
    api: { major: 1, minor: 10 },
    grantedCapabilities: ['workspace:read', 'agent:read'],
    host: {
      async call(method) {
        if (method === 'workspace.list')
          return {
            truncated: false,
            workspaces: [
              {
                id: 'empty',
                name: 'folder',
                path: '/dev/null/not-a-folder',
                kind: 'folder',
                hostId: 'local',
                branch: null,
              },
            ],
          }
        if (method === 'project.list') return { projects: [], truncated: false }
        if (method === 'agents.list') return { agents: [] }
        if (method === 'terminal.list') return { terminals: [], truncated: false }
        throw Error('Chamada não prevista')
      },
    },
    panels: {
      handle(key, fn) {
        handlers.set(key, fn)
        return {
          dispose() {
            handlers.delete(key)
          },
        }
      },
      post(_, value) {
        assertWire(value)
      },
    },
  })
  try {
    const handler = handlers.get('inventory.read')
    const op = 'wire-json-0001'
    const context = { signal: new AbortController().signal }
    const reply = await handler({ op, refresh: true }, context)
    assertWire(reply)
    assert.equal(reply.op, op)
    assert.equal(reply.data.workspaces[0].exists, false)
    const manage = handlers.get('doca.operation')
    const list = await manage({ id: op, action: 'catalog' }, context)
    assertWire(list)
    assert.equal(list.ok, true)
    assert.deepEqual(list.result, [])
    const missing = await manage({ id: op, action: 'config', key: 'absent' }, context)
    assertWire(missing)
    assert.equal(missing.ok, false)
    assert.equal(missing.error.code, 'invalid_root')
    const { epoch, revision } = reply.data
    assert.deepEqual(await handler({ op, refresh: false, epoch, revision }, context), { op, data: null })
  } finally {
    deactivate()
  }
})

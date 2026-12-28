import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { capture, launch, stopManaged, readiness, scrub } from '../worker/lifecycle.js'
import { localPort, listeners, owners, proposePort } from '../worker/network.js'
import { managedGroup, ps, sameIdentity } from '../worker/processes.js'
test('Logs por linha ocultam dados sensíveis, inclusive entre blocos', () => {
  const logs = []
  const sink = capture((line) => logs.push(line.text), ['disposable-test-value'])('stdout')
  sink.data(Buffer.from('único\ndisposable-'))
  sink.data(
    Buffer.from(
      'test-value\nAuthorization: private\n-----BEGIN CERT-----\nopaque\n-----END CERT-----\nsafe\n',
    ),
  )
  sink.end()
  assert.equal(logs[0], 'único')
  assert.equal(logs.at(-1), 'safe')
  assert.doesNotMatch(logs.join('\n'), /disposable|private|opaque/)
  assert.ok(scrub(['redis://', 'user:', 'pass', '@example.invalid'].join('')).includes('omitida'))
})
test(
  'Conflito, porta alternativa, troca depois da prévia, prova de identidade e saúde real',
  { skip: process.platform !== 'darwin', timeout: 20000 },
  async (t) => {
    const one = await localPort(0)
    let m, other
    try {
      const table = await listeners()
      await assert.rejects(proposePort({ mode: 'fixed', value: one.port }, undefined, new Set(), table), {
        code: 'port_busy',
      })
      const port = await proposePort(
        { mode: 'env', value: one.port, key: 'PORT' },
        undefined,
        new Set(),
        table,
      )
      const explicit = await proposePort(
        { mode: 'arg', value: one.port, key: '--port' },
        one.port,
        new Set(),
        table,
      )
      assert.equal(explicit.requested, one.port)
      assert.notEqual(explicit.port, one.port)
      assert.equal(explicit.ownerPid, process.pid)
      assert.equal(port.ownerPid, process.pid)
      assert.notEqual(port.port, one.port)
      other = await localPort(port.port)
      await assert.rejects(localPort(port.port), { code: 'port_busy' })
      await other.release()
      other = undefined
      const lines = []
      m = await launch(
        {
          file: process.execPath,
          args: [
            '-e',
            "require('http').createServer((req,res)=>{res.writeHead(req.url==='/ok'?200:503);res.end()}).listen(+process.env.PORT,'127.0.0.1',()=>console.log('listening'))",
          ],
          cwd: tmpdir(),
          env: { PORT: String(port.port) },
        },
        (x) => lines.push(x),
      )
      const group = await managedGroup(m.identity.group)
      assert.equal(group.has(process.pid), false)
      assert.ok(sameIdentity(m.identity, group.get(m.identity.pid)))
      assert.equal(group.get(m.main)?.ppid, m.identity.pid)
      assert.ok([...group.values()].every((row) => row.group === m.identity.group))
      for (let i = 0; i < 60 && !lines.some((line) => line.text === 'listening'); i++) await wait(50)
      const run = { processes: [], port: port.port }
      const step = { recipe: { health: { type: 'http', path: '/ok' } } }
      assert.ok(await readiness(m, run, step))
      assert.equal(run.listener, m.main)
      step.recipe.health.path = '/bad'
      assert.equal(await readiness(m, run, step), false)
      assert.ok(lines.some((x) => x.text === 'listening'))
      await assert.rejects(stopManaged({ ...m, identity: { ...m.identity, started: 'different' } }), {
        code: 'identity',
      })
      assert.ok((await ps()).has(m.main))
      t.diagnostic('Grupo próprio ' + m.identity.group + ' • filho ' + m.main + ' • porta ' + port.port)
      await stopManaged(m, port.port)
      assert.equal((await managedGroup(m.identity.group)).size, 0)
      m = undefined
      assert.equal(owners(await listeners(), one.port)[0]?.pid, process.pid)
    } finally {
      if (m) await stopManaged(m)
      if (other) await other.release()
      await one.release()
    }
  },
)

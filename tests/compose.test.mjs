import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { reconcile } from '../worker/recovery.js'
import { Resources, owned } from '../worker/resources.js'
import { localPort, destination } from '../worker/network.js'
import { localDocker } from '../worker/docker.js'
test(
  'Compose real • dois consumidores, saúde, liberação seletiva e limpeza sem volumes',
  { skip: process.platform !== 'darwin' || process.env.DOCA_TEST_DOCKER !== '1', timeout: 45000 },
  async (t) => {
    const client = await localDocker()
    await client.exec(['image', 'inspect', 'redis:7-alpine', '--format', '{{.Id}}'])
    const root = await realpath(await mkdtemp(join(tmpdir(), 'doca-compose-')))
    const port = await localPort(0)
    const r = { id: 'cache', service: 'cache', file: 'compose.yaml', published: port.port, internal: 6379 }
    const raw = [
      'services:',
      '  cache:',
      '    image: redis:7-alpine',
      '    tmpfs:',
      '      - /data',
      '    ports:',
      '      - "127.0.0.1:' + port.port + ':6379"',
      '    healthcheck:',
      '      test: ["CMD", "redis-cli", "ping"]',
      '      interval: 1s',
      '      timeout: 1s',
      '      retries: 5',
    ].join('\n')
    await writeFile(join(root, 'compose.yaml'), raw)
    const one = { id: 'one', root, resourceIds: [] },
      two = { id: 'two', root, resourceIds: [] }
    const resources = new Resources()
    const step = {
      resources: [r],
      database: { id: 'test', protocol: 'redis', port: port.port, compose: r.id },
      profiles: [],
    }
    await port.release()
    try {
      await resources.acquire(one, step)
      await resources.acquire(two, step)
      const [usage, db] = resources.view()
      assert.equal(resources.view().length, 2)
      assert.ok(usage.exclusive && usage.transport && db.destination)
      assert.deepEqual(usage.consumers, ['one', 'two'])
      const id = usage.container
      const req = { origin: 'agent', owner: 'lab', root, runId: one.id }
      const stopped = [one, two].map((v) => ({
        ...v,
        owner: req.owner,
        origin: 'agent',
        status: 'interrupted',
      }))
      const [receipt] = resources.receipts(stopped)
      assert.equal(receipt.container, id)
      await assert.rejects(reconcile({ ...req, owner: 'other' }, receipt, stopped, [], owned), {
        code: 'not_owned',
      })
      await assert.rejects(reconcile(req, receipt, stopped, resources.view(), owned), { code: 'shared' })
      await assert.rejects(reconcile(req, { ...receipt, started: 'changed' }, stopped, [], owned), {
        code: 'identity',
      })
      const plan = await reconcile(req, receipt, stopped, [], owned)
      assert.equal(plan.found, true)
      assert.equal(plan.networkFound, true)
      await assert.rejects(reconcile({ ...req, confirm: 'stale' }, receipt, stopped, [], owned), {
        code: 'conflict',
      })
      const state = await client.exec([
        'inspect',
        '--type',
        'container',
        '--format',
        '{{.State.Health.Status}} {{range .Mounts}}{{.Type}} {{end}}',
        id,
      ])
      assert.ok(state.startsWith('healthy') && !state.includes('volume'))
      const network = await client.exec([
        'inspect',
        '--type',
        'container',
        '--format',
        '{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}',
        id,
      ])
      t.diagnostic(
        'Stack ' +
          client.engine +
          ' • ID ' +
          id.slice(0, 12) +
          ' • rede ' +
          network.slice(0, 12) +
          ' • 127.0.0.1:' +
          port.port +
          ' → 6379 • ' +
          state,
      )
      await resources.release(one)
      assert.ok(await destination(port.port, 'redis'))
      assert.deepEqual(usage.consumers, ['two'])
      // Hold the real resource while an isolated failure blocks the ownership check.
      const lease = resources.leases.get(usage.id)
      const original = lease.client.exec
      lease.client.exec = async () => {
        throw Error('offline')
      }
      try {
        await assert.rejects(resources.release(two), { code: 'release_failed' })
        assert.deepEqual(usage.consumers, ['two'])
        assert.equal(resources.receipts(stopped)[0].container, id)
        await assert.rejects(resources.acquire({ id: 'third', root, resourceIds: [] }, step), {
          code: 'recovery_required',
        })
        assert.ok(await destination(port.port, 'redis'))
      } finally {
        lease.client.exec = original
      }
      await resources.release(two)
      assert.equal(resources.receipts(stopped).length, 0)
      assert.equal(await destination(port.port, 'redis'), false)
      assert.equal(await client.exec(['ps', '-aq', '--filter', 'id=' + id]), '')
      assert.equal(await client.exec(['network', 'ls', '-q', '--filter', 'id=' + network]), '')
    } finally {
      await resources.release(one)
      await resources.release(two)
      await rm(root, { recursive: true, force: true })
    }
  },
)

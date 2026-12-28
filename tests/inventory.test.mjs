import test from 'node:test'
import assert from 'node:assert/strict'
import { associate, isLocal, Inventory, readWorkspaces } from '../worker/inventory.js'
import { validRequest, visible, version } from '../worker/model.js'
import { attachFiles, attachListeners, parsePs, sameIdentity, groupProcesses } from '../worker/processes.js'
import { bindings } from '../worker/docker.js'
import { inside, home } from '../worker/tools.js'
import activate, { deactivate } from '../worker/index.js'
const git = { root: '/r', branch: 'main', common: '/r/.git', head: 'a'.repeat(40) }
const w = {
  id: 'one',
  path: '/r',
  name: 'root',
  projectId: 'p',
  local: true,
  exists: true,
  git,
  hostId: 'local',
  kind: 'worktree',
}
const signal = () => new AbortController().signal

test('Associação por raiz, revisão, caminho físico e Git comum', () => {
  assert.equal(inside('/r', '/rx'), false)
  assert.equal(associate('/r/service', git, [w]).certainty, 'confirmada')
  assert.equal(associate('/r/app', undefined, [w]).certainty, 'provável')
  assert.equal(associate('/rx', undefined, [w]).certainty, 'desconhecida')
  assert.equal(associate('/r/app', git, [w, { ...w, id: 'twice' }]).workspaceId, undefined)
  const linked = associate('/t/w', { ...git, root: '/t' }, [w])
  assert.equal(visible(linked, 'workspace', w), false)
  assert.equal(visible(linked, 'project', w), true)
  assert.equal(visible(linked, 'unlinked', w), false)
  assert.equal(visible(linked, 'host'), true)
  const unknown = associate(home + '/file', undefined, [{ ...w, home: true, path: home }])
  assert.equal(visible(unknown, 'unlinked'), true)
  assert.equal(visible(unknown, 'workspace', w), false)
})
test('Um worktree de subprojeto em outra pasta herda só o escopo de projeto, com evidência provável', () => {
  const parent = { ...w, kind: 'folder', git: undefined }
  const linked = { ...git, common: '/r/backend/.git', root: '/outside/feature' }
  const proof = associate(linked.root, linked, [parent])
  assert.equal(proof.certainty, 'provável')
  assert.ok(visible(proof, 'project', parent))
  assert.equal(visible(proof, 'workspace', parent), false)
  assert.ok(
    visible(
      associate(linked.root, linked, [parent, { ...parent, id: 'second', projectId: 'other' }]),
      'unlinked',
    ),
  )
  assert.ok(visible(associate(linked.root, linked, [{ ...parent, local: false }]), 'unlinked'))
  assert.ok(visible(associate(linked.root, { ...linked, common: '/rx/backend/.git' }, [parent]), 'unlinked'))
})
test('Host remoto ou desconhecido exige comprovação, mesmo com nome ou caminho idêntico', () => {
  assert.equal(isLocal({ ...w, hostId: 'remote' }, []), false)
  const ambiguous = { ...w, hostId: null, kind: 'folder' }
  assert.equal(isLocal(ambiguous, []), false)
  assert.equal(isLocal(ambiguous, [{ id: 'p', hostId: 'local', path: w.path }]), true)
  assert.equal(isLocal(ambiguous, [{ id: 'p', hostId: 'local', path: '/other' }]), false)
  assert.equal(associate('/r', git, [{ ...w, local: false }]).workspaceId, undefined)
})
test('Diretório ausente e terminais negados não viram sucesso vazio', async () => {
  const warnings = []
  const [space] = await readWorkspaces(
    {
      workspaces: async () => ({ workspaces: [{ ...w, path: '/dev/null/absent' }] }),
      projects: async () => ({ projects: [] }),
      terminals: async () => {
        throw Error()
      },
    },
    warnings,
    async () => undefined,
  )
  assert.equal(space.exists, false)
  assert.equal(space.terminals, null)
  assert.equal(space.agents, null)
  assert.ok(warnings.length >= 2)
})
test('Agrupa pai e filho por execução, preserva outro worker, transportes e processos sem porta', () => {
  const list = [
    '501 50 1 50 node',
    '501 51 50 50 node',
    '501 52 1 52 Python',
    '501 53 1 53 node_repl',
    '501 54 1 54 session-manager-',
    '502 55 1 55 node',
  ]
  const table = parsePs(
    list.map((x) => x.replace(/ (\S+)$/, ' ?? Mon Jan  2 12:00:00 2023 1.2 900 $1    ')).join('\n'),
    501,
  )
  assert.equal(table.size, 5)
  attachFiles(table, 'p50\nfcwd\nn/r\nftxt\nn/bin/node\np54\nftxt\nn/bin/session-manager-plugin')
  attachListeners(table, 'p51\nn[::1]:1234\nn[::1]:1234\np55\nn*:1234')
  assert.equal(table.get(54).kind, 'tunnel')
  assert.equal(table.get(50).executable, '/bin/node')
  assert.deepEqual(table.get(51).listeners, ['[::1]:1234'])
  assert.deepEqual(
    groupProcesses([...table.values()].reverse(), table).map((g) => g.map((p) => p.pid)),
    [[54], [53], [52], [50, 51]],
  )
})
test('Recusa PID reciclado e grupo diferente', () => {
  const id = { pid: 50, group: 50, started: 'first' }
  assert.equal(sameIdentity(id, { ...id, started: 'later' }), false)
  assert.equal(sameIdentity(id, { ...id, group: 4 }), false)
  assert.equal(sameIdentity(id, undefined), false)
})
test('Separa a porta interna das publicações IPv4 e IPv6', () => {
  assert.deepEqual(
    bindings({
      '2000/tcp': null,
      '3000/tcp': [
        { HostIp: '::', HostPort: '5000' },
        { HostIp: '127.0.0.1', HostPort: '5000' },
      ],
    }),
    [
      { internal: '2000/tcp', published: [] },
      { internal: '3000/tcp', published: ['[::]:5000', '127.0.0.1:5000'] },
    ],
  )
})
test('Um único coletor atende dois consumidores. O cancelamento de um não derruba o outro', async () => {
  let n = 0,
    release
  const service = new Inventory(
    async () => {
      n++
      await new Promise((r) => (release = r))
      return { version, at: Date.now() }
    },
    () => {},
  )
  const first = new AbortController()
  const pending = service.get(true, first.signal)
  const second = service.get(true, signal())
  first.abort()
  release()
  await assert.rejects(pending)
  const snapshot = await second
  assert.equal(snapshot.revision, 1)
  assert.strictEqual(await service.get(false, signal()), snapshot)
  assert.equal(n, 1)
  service.stop()
})
test('Sem permissão não há coleta nem comandos livres', async () => {
  let handle,
    disposed = 0
  const input = { op: 'operation1', refresh: true }
  assert.ok(validRequest(input))
  assert.ok(!validRequest({ ...input, cmd: 'echo' }))
  activate({
    api: { major: 1, minor: 10 },
    grantedCapabilities: [],
    panels: {
      handle: (name, fn) => {
        if (name === 'inventory.read') handle = fn
        return { dispose: () => disposed++ }
      },
    },
  })
  try {
    await assert.rejects(handle(input, { signal: signal() }), { code: 'capability_denied' })
    await assert.rejects(handle({}, {}), { code: 'invalid_params' })
  } finally {
    deactivate()
  }
  assert.ok(disposed >= 1)
})
test('Raiz de outro grupo no mesmo diretório não é absorvida pelo supervisor', () => {
  const table = parsePs(
    ['501 101 1 101', '501 102 101 102', '501 103 102 102']
      .map((s) => s + ' ?? Mon Jan  2 12:00:00 2023 0 100 node')
      .join('\n'),
    501,
  )
  for (const p of table.values()) p.cwd = '/project'
  assert.deepEqual(
    groupProcesses([...table.values()], table).map((g) => g.map((p) => p.pid)),
    [[101], [102, 103]],
  )
})
test('Docker indisponível é parcial, sem alterar o engine nem o contexto', async () => {
  const { readDocker } = await import('../worker/docker.js')
  const warnings = []
  const data = await readDocker(warnings, AbortSignal.abort())
  assert.equal(data.available, false)
  assert.equal(warnings.length, 1)
})
test('Uma atualização tardia refaz a leitura iniciada antes da partida sem criar coletores paralelos', async () => {
  let n = 0,
    active = 0,
    peak = 0,
    end
  const service = new Inventory(
    async () => {
      n++
      active++
      peak = Math.max(peak, active)
      if (n === 1) await new Promise((resolve) => (end = resolve))
      active--
      return { version, at: Date.now() }
    },
    () => {},
  )
  const first = service.get(true, signal())
  await new Promise((resolve) => setTimeout(resolve, 520))
  const next = service.get(true, signal()),
    another = service.get(true, signal())
  end()
  assert.equal((await first).revision, 1)
  assert.equal((await next).revision, 2)
  assert.equal((await another).revision, 2)
  assert.equal(n, 2)
  assert.equal(peak, 1)
  service.invalidate()
  assert.equal((await service.get(false, signal())).revision, 3)
  service.stop()
})

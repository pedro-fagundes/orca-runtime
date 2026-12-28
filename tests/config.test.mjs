import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync, spawn } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm, realpath, stat, access, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
import { validate, emptyConfig } from '../worker/schema.js'
import { localPort, owners, listeners } from '../worker/network.js'
import { ps } from '../worker/processes.js'
import { requirements } from '../worker/python.js'
import { program } from '../worker/tools.js'
const baseRecipe = {
  id: 'api',
  dir: '.',
  runtime: 'node',
  entry: { kind: 'file', path: 'server.mjs' },
  environment: 'test',
  needs: [],
  compose: [],
  health: { type: 'process' },
}
const doc = { ...emptyConfig(), recipes: [baseRecipe] }
test('Contrato estrito sem shell, path traversal, ciclos ou fallback para produção', () => {
  for (const delta of [
    { command: 'test' },
    { dir: '../other' },
    { entry: { kind: 'file', path: '.env.js' } },
    { needs: ['api'] },
    { environment: 'production' },
    { aws: 'invalid profile' },
    { port: { mode: 'env', value: 6000, key: 'PATH' } },
    { entry: { kind: 'package', manager: 'npm', script: '--flag' } },
  ])
    assert.throws(() => validate({ ...doc, recipes: [{ ...baseRecipe, ...delta }] }))
})
const cli = resolve('worker/cli.js'),
  daemon = resolve('worker/supervisor.js')
async function fixture(t) {
  const base = await realpath(
    await mkdtemp(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'doca-test-')),
  )
  const root = join(base, 'repo')
  const env = {
    HOME: base,
    PATH: process.env.PATH,
    USER: process.env.USER,
    LANG: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        ...args,
      ],
      { cwd: base, env, stdio: 'ignore' },
    )
  git('init', '-b', 'main', root)
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { dev: 'node server.mjs', postinstall: 'exit 1' } }),
  )
  await writeFile(
    join(root, 'server.mjs'),
    "import {createServer} from 'node:http'\ncreateServer((_,res)=>res.end('ok')).listen(+process.env.PORT,'127.0.0.1',()=>{console.log('server up');console.log('password=private-test')})",
  )
  git('-C', root, 'add', 'package.json', 'server.mjs')
  git('-C', root, 'commit', '-m', 'Initial')
  const call = (cmd, args = [], input, negative = false) => {
    const child = spawnSync(process.execPath, [cli, cmd, ...args, ...(input ? ['--stdin'] : [])], {
      env,
      cwd: root,
      encoding: 'utf8',
      input: input ? JSON.stringify(input) : undefined,
      timeout: 25000,
    })
    const value = JSON.parse(child.stdout)
    assert.equal(value.ok, !negative, JSON.stringify(value.error ?? {}))
    if (value.ok) {
      assert.equal(value.root, root)
      assert.match(value.host, /^[a-f0-9]+$/)
    }
    return value.ok ? value.result : value.error
  }
  t.after(() => rm(base, { recursive: true, force: true }))
  return { base, root, env, call, git }
}
test('Agente • descoberta, revisão externa, conflito concorrente, reversão e worktree descartável', async (t) => {
  const { call, root, base, git } = await fixture(t)
  await symlink(base, join(root, 'loop'))
  const d = call('detect')
  assert.equal(d.proposal.recipes.length, 1)
  assert.equal(call('register').result, 'cadastrado')
  assert.equal(call('register').result, 'inalterado')
  assert.equal(call('validate', [], doc).valid, true)
  const review = call('diff', [], doc)
  const commit = call('apply', ['--expected', review.revision, '--confirm', review.confirm], doc)
  assert.equal(commit.changed, true)
  assert.equal(call('register').result, 'manual preservado')
  assert.equal(
    call('apply', ['--expected', review.revision, '--confirm', review.confirm], doc, true).code,
    'conflict',
  )
  const second = call('diff', [], doc)
  assert.equal(
    call('apply', ['--expected', second.revision, '--confirm', second.confirm], doc).changed,
    false,
  )
  const plan = call('export')
  assert.equal(plan.revision, 'absent')
  const dest = join(root, '.orca', 'runtime.json')
  const first = call('export', ['--project-file', '--expected', plan.revision, '--confirm', plan.confirm])
  const read = call('import', ['--preview'])
  assert.equal(read.changes.length, 0)
  const next = call('export')
  const other = JSON.stringify(emptyConfig())
  await writeFile(dest, other)
  assert.equal(
    call('import', ['--expected', read.revision, '--confirm', read.confirm], undefined, true).code,
    'conflict',
  )
  assert.equal(call('config').revision, commit.revision)
  assert.equal(
    call(
      'export',
      ['--project-file', '--expected', next.revision, '--confirm', next.confirm],
      undefined,
      true,
    ).code,
    'conflict',
  )
  assert.equal(await readFile(dest, 'utf8'), other)
  const change = call('export')
  const updated = call('export', [
    '--project-file',
    '--expected',
    change.revision,
    '--confirm',
    change.confirm,
  ])
  const roll = call('rollback', [
    '--project-file',
    '--previous',
    updated.previous,
    '--expected',
    updated.revision,
    '--confirm',
    updated.revision,
  ])
  assert.equal(await readFile(dest, 'utf8'), other)
  call('rollback', [
    '--project-file',
    '--previous',
    'absent',
    '--expected',
    roll.revision,
    '--confirm',
    roll.revision,
  ])
  await assert.rejects(access(dest))
  const restore = call('rollback', [
    '--previous',
    commit.previous,
    '--expected',
    commit.revision,
    '--confirm',
    commit.revision,
  ])
  assert.equal(restore.changed, true)
  const w = ['--source', 'main', '--branch', 'test-branch']
  const wt = call('worktree', w)
  assert.ok(call('worktree', [...w, '--confirm', wt.confirm]).created)
  assert.equal(
    execFileSync('git', ['-C', root, 'branch', '--show-current'], { encoding: 'utf8' }).trim(),
    'main',
  )
  assert.ok((await stat(join(wt.path, 'server.mjs'))).isFile())
})
test(
  'CLI e supervisor • aprovação, execução por agente, repetição, logs, propriedade e reinício explícito',
  { skip: process.platform !== 'darwin', timeout: 70000 },
  async (t) => {
    const { call, root, base, env } = await fixture(t)
    const server = spawn(process.execPath, [daemon, '--foreground'], { cwd: base, env, stdio: 'ignore' })
    const exited = once(server, 'exit')
    try {
      const port = await localPort(0)
      const conf = {
        ...doc,
        recipes: [
          {
            ...baseRecipe,
            port: { value: port.port, mode: 'env', key: 'PORT' },
            health: { type: 'http', path: '/ready' },
          },
        ],
      }
      await port.release()
      const review = call('diff', [], conf)
      call('apply', ['--expected', review.revision, '--confirm', review.confirm], conf)
      const sock = join(base, 'Library', 'Application Support', 'Doca', 'control.sock')
      assert.equal((await stat(sock)).mode & 0o777, 0o600)
      const opts = ['--recipe', 'api', '--owner', 'first']
      const { plan } = call('start', opts)
      const args = [...opts, '--request', plan.request, '--confirm', plan.confirm]
      const { run } = call('start', args)
      t.diagnostic('Execução ' + run.id + ' • PID ' + run.listener + ' • ' + run.url)
      assert.equal(run.status, 'ready')
      assert.equal(run.origin, 'agent')
      assert.equal(call('start', args).run.id, run.id)
      assert.equal(call('list').view.runs.length, 1)
      assert.equal(call('get', ['--run', run.id]).run.listener, run.listener)
      assert.equal(call('stop', ['--owner', 'second', '--run', run.id], undefined, true).code, 'not_owned')
      const logs = call('logs', ['--run', run.id])
        .logs.map((v) => v.text)
        .join('\n')
      assert.match(logs, /server up/)
      assert.doesNotMatch(logs, /private-test/)
      const redo = [...opts, '--run', run.id]
      const again = call('restart', redo).plan
      const replacement = call('restart', [
        ...redo,
        '--request',
        again.request,
        '--confirm',
        again.confirm,
      ]).run
      assert.notEqual(replacement.id, run.id)
      assert.equal(replacement.port, run.port)
      assert.equal(call('stop', ['--owner', 'first', '--run', replacement.id]).run.status, 'stopped')
      assert.equal((await ps()).has(replacement.listener), false)
      assert.equal((await ps()).has(run.listener), false)
    } finally {
      if (server.exitCode === null) server.kill('SIGTERM')
      await exited
    }
  },
)
test('Checkout alterado após revisão fica bloqueado antes da partida', async (t) => {
  const { root, call, env, base } = await fixture(t)
  const review = call('diff', [], doc)
  call('apply', ['--expected', review.revision, '--confirm', review.confirm], doc)
  await writeFile(join(root, 'server.mjs'), "throw Error('never run')")
  const supervisor = spawn(process.execPath, [daemon, '--foreground'], { cwd: base, env, stdio: 'ignore' })
  const done = once(supervisor, 'exit')
  try {
    for (let i = 0; i < 40 && !call('status').view.online; i++) await pause(40)
    const problem = call('plan', ['--recipe', 'api'], undefined, true)
    assert.equal(problem.code, 'review_required')
    assert.equal(call('list').view.runs.length, 0)
  } finally {
    if (supervisor.exitCode === null) supervisor.kill('SIGTERM')
    await done
  }
})

test('Declarações Python identificam distribuições diretas, sem resolver URLs e marcadores', () => {
  const parsed = requirements(
    '[project]\ndependencies = ["Doca_App>=1.0", "Other[http]~=3.2"]',
    'doca-app\n-r stale.txt\noption;python_version<"3.8"\nthing @ https://example.invalid/pkg\n',
  )
  assert.deepEqual([...parsed.names], ['doca-app', 'other'])
  assert.equal(parsed.skipped, 3)
})
test(
  'Agente Python • .venv sem pip, entrada e dependência ausentes, HTTP gerenciado e limpeza',
  { skip: process.platform !== 'darwin', timeout: 55000 },
  async (t) => {
    const python = await program('python3')
    if (!python) return t.skip('Python 3 indisponível')
    const { root, call, base, env } = await fixture(t)
    execFileSync(python, ['-I', '-B', '-m', 'venv', '--without-pip', '.venv'], {
      cwd: root,
      env,
      stdio: 'ignore',
      timeout: 15000,
    })
    const lease = await localPort(0)
    const port = lease.port
    await lease.release()
    const supervisor = spawn(process.execPath, [daemon, '--foreground'], { cwd: base, env, stdio: 'ignore' })
    const done = once(supervisor, 'exit')
    try {
      for (let i = 0; i < 40 && !call('status').view.online; i++) await pause(40)
      assert.equal(call('status').view.supervisor, supervisor.pid)
      const options = ['--recipe', 'py', '--owner', 'python-test']
      const conf = {
        ...doc,
        recipes: [
          {
            ...baseRecipe,
            id: 'py',
            runtime: 'python',
            entry: { kind: 'module', name: 'local_service' },
            port: { mode: 'env', key: 'PORT', value: port },
            health: { type: 'http', path: '/check' },
          },
        ],
      }
      const apply = () => {
        const view = call('diff', [], conf)
        call('apply', ['--expected', view.revision, '--confirm', view.confirm], conf)
      }
      apply()
      assert.equal(call('plan', options, undefined, true).code, 'missing_module')
      await writeFile(
        join(root, 'local_service.py'),
        [
          'import os',
          'from http.server import BaseHTTPRequestHandler, HTTPServer',
          'open("started","w").close()',
          'class Handle(BaseHTTPRequestHandler):',
          '    def do_GET(self):',
          '        self.send_response(200 if self.path == "/check" else 404)',
          '        self.end_headers()',
          'print("py-ready",flush=True)',
          'HTTPServer(("127.0.0.1", int(os.environ["PORT"])),Handle).serve_forever()',
        ].join('\n'),
      )
      const req = join(root, 'requirements.txt')
      await writeFile(req, 'doca-no-such-project-test-only==0.0.0')
      assert.equal(call('plan', options, undefined, true).code, 'review_required')
      apply()
      assert.equal(call('plan', options, undefined, true).code, 'dependencies_missing')
      await writeFile(req, '# no dependencies\n')
      apply()
      const { plan } = call('plan', options)
      assert.deepEqual(plan.steps[0].python, { virtual: true, checked: 0, skipped: 0 })
      const source = join(root, 'local_service.py')
      const entry = await readFile(source, 'utf8')
      await writeFile(source, entry + '\n# changed')
      assert.equal(call('plan', options, undefined, true).code, 'review_required')
      await writeFile(source, entry)
      await assert.rejects(access(join(root, 'started')))
      const { run } = call('start', [...options, '--request', plan.request, '--confirm', plan.confirm])
      assert.equal(run.status, 'ready')
      assert.equal(run.url, 'http://127.0.0.1:' + port + '/check')
      assert.ok(call('logs', ['--run', run.id]).logs.some((v) => v.text === 'py-ready'))
      assert.equal(call('stop', ['--owner', 'python-test', '--run', run.id]).run.status, 'stopped')
      assert.equal((await ps()).has(run.listener), false)
      const released = await localPort(port)
      await released.release()
      t.diagnostic(
        'Python ' +
          plan.steps[0].version +
          ' • ' +
          run.id +
          ' • listener ' +
          run.listener +
          ' e porta ' +
          port +
          ' liberados',
      )
    } finally {
      if (supervisor.exitCode === null && !supervisor.signalCode) supervisor.kill('SIGTERM')
      await done
    }
  },
)

test(
  'Um novo dono da porta é preservado e não retém a dependência da execução anterior',
  { skip: process.platform !== 'darwin', timeout: 55000 },
  async (t) => {
    const { root, call, base, env } = await fixture(t)
    const supervisor = spawn(process.execPath, [daemon, '--foreground'], { cwd: base, env, stdio: 'ignore' })
    const done = once(supervisor, 'exit')
    let db, lease, replacement
    try {
      for (let i = 0; i < 40 && !call('status').view.online; i++) await pause(40)
      assert.equal(call('status').view.supervisor, supervisor.pid)
      db = await localPort(0)
      lease = await localPort(0)
      const port = lease.port
      await writeFile(
        join(root, 'server.mjs'),
        [
          "import {createServer} from 'node:net'",
          "import {existsSync,writeFileSync} from 'node:fs'",
          "const server=createServer(socket=>socket.destroy()).listen(+process.env.PORT,'127.0.0.1')",
          "setInterval(()=>{if(server.listening&&existsSync('yield'))server.close(()=>writeFileSync('released',''))},75)",
        ].join('\n'),
      )
      const conf = {
        ...doc,
        databases: [{ id: 'db', protocol: 'tcp', port: db.port, environment: 'test' }],
        recipes: [
          {
            ...baseRecipe,
            database: 'db',
            port: { mode: 'env', key: 'PORT', value: port },
            health: { type: 'tcp' },
          },
        ],
      }
      const review = call('diff', [], conf)
      call('apply', ['--expected', review.revision, '--confirm', review.confirm], conf)
      await lease.release()
      lease = undefined
      const { plan } = call('plan', ['--recipe', 'api'])
      const { run } = call('start', ['--recipe', 'api', '--request', plan.request, '--confirm', plan.confirm])
      assert.equal(call('list').view.resources.length, 1)
      await writeFile(join(root, 'yield'), '')
      for (let i = 0; i < 80; i++) {
        try {
          await access(join(root, 'released'))
          break
        } catch {
          await pause(50)
        }
      }
      replacement = await localPort(port)
      for (let i = 0; i < 2; i++) {
        assert.equal(call('stop', ['--run', run.id], undefined, true).code, 'port_busy')
        const prior = call('get', ['--run', run.id]).run
        assert.equal(prior.status, 'failed')
        assert.ok(prior.issue.includes(String(process.pid)))
        assert.equal(prior.processes.length, 0)
        assert.equal(call('list').view.resources.length, 0)
        assert.ok(owners(await listeners(), port).every((p) => p.pid === process.pid))
        assert.ok(owners(await listeners(), db.port).some((p) => p.pid === process.pid))
        assert.equal((await ps()).has(run.listener), false)
      }
      await replacement.release()
      replacement = undefined
      assert.equal(call('stop', ['--run', run.id]).run.status, 'stopped')
    } finally {
      if (lease) await lease.release()
      if (replacement) await replacement.release()
      if (db) await db.release()
      if (supervisor.exitCode === null && !supervisor.signalCode) supervisor.kill('SIGTERM')
      await done
    }
  },
)

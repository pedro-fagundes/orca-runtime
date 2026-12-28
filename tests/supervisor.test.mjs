import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtemp, readFile, realpath, writeFile, rm, stat, access, mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { ps } from '../worker/processes.js'
import { listeners, owners, localPort } from '../worker/network.js'
import { launch, stopManaged } from '../worker/lifecycle.js'
const darwin = { skip: process.platform !== 'darwin', timeout: 40000 }
async function testRoot(t) {
  const home = await realpath(await mkdtemp('/private/tmp/doca-supervisor-'))
  const env = { HOME: home, PATH: process.env.PATH, USER: process.env.USER, LC_ALL: 'C' }
  const root = join(home, 'checkout')
  await mkdir(root)
  t.after(() => rm(home, { recursive: true, force: true }))
  return { home, root, env }
}
test('Renovação em três níveis invalida prévias sem parar a versão em uso', darwin, async (t) => {
  const { root, env } = await testRoot(t)
  execFileSync(process.execPath, [resolve('tests/renewal.case.mjs')], { env, cwd: root, timeout: 32000 })
})
const asModule = (file) => JSON.stringify(pathToFileURL(resolve('worker', file + '.js')).href)
test(
  'Instalação sob decisão explícita, reversão e conflito em pasta isolada. Sem chamadas ao launchd',
  darwin,
  async (t) => {
    const { home, root, env } = await testRoot(t)
    await mkdir(join(home, 'Library'))
    const entry = join(root, 'login.mjs')
    await writeFile(
      entry,
      [
        'import {login,buildPlist} from ' + asModule('login'),
        'import {homedir} from "node:os"',
        'import assert from "node:assert/strict"',
        'import {execFileSync} from "node:child_process"',
        'import {access,readFile,writeFile,stat} from "node:fs/promises"',
        'assert.equal(homedir(),' + JSON.stringify(home) + ')',
        'let loaded=false, fail=false, busy=false, calls=0',
        'const sys={loaded:async()=>loaded,snapshot:async()=>({online:loaded,persistent:loaded,runs:busy?[{status:"ready"}]:[],resources:[]}),set:async (op,file)=>{calls++;assert.ok(file.startsWith(homedir()+"/Library/LaunchAgents/"));execFileSync("/usr/bin/plutil",["-lint",file]);if(fail)throw Error("denied");loaded=op==="install"}}',
        'const first=await login("install",undefined,sys), file=first.state.file',
        'assert.ok(first.preview&&first.confirm);assert.equal(calls,0);await assert.rejects(access(file))',
        'await assert.rejects(login("install","invalid",sys),{code:"conflict"})',
        'fail=true;await assert.rejects(login("install",first.confirm,sys));await assert.rejects(access(file));fail=false',
        'assert.ok((await login("install",first.confirm,sys)).state.loaded)',
        'assert.equal((await stat(file)).mode&511,384)',
        'const old=await readFile(file,"utf8");assert.ok(old.includes("--foreground"));assert.ok(!old.includes("EnvironmentVariables"))',
        'assert.ok(buildPlist("/a&b","/c<d").includes("/a&amp;b"))',
        'const p=await login("remove",undefined,sys);busy=true',
        'await assert.rejects(login("remove",p.confirm,sys),{code:"in_use"});busy=false',
        'await writeFile(file,old+" ");await assert.rejects(login("remove",p.confirm,sys),{code:"conflict"})',
        'assert.ok(loaded);await writeFile(file,old)',
        'assert.equal((await login("remove",p.confirm,sys)).state.installed,false);await assert.rejects(access(file))',
        'assert.equal(calls,3);assert.equal(loaded,false)',
      ].join('\n'),
    )
    execFileSync(process.execPath, [entry], { env, cwd: root, timeout: 10000 })
  },
)
async function eventually(fn, limit = 8000) {
  const end = Date.now() + limit
  do {
    if (await fn()) return
    await wait(110)
  } while (Date.now() < end)
  assert.fail('O estado esperado não foi observado no limite do teste.')
}
test(
  'O líder de grupo aplica seu próprio prazo durante a indisponibilidade do supervisor',
  darwin,
  async (t) => {
    const { root } = await testRoot(t)
    const lease = await localPort(0),
      port = lease.port
    await lease.release()
    const deadline = Date.now() + 2800
    const m = await launch(
      {
        file: process.execPath,
        args: ['-e', "require('node:net').createServer().listen(" + port + ",'127.0.0.1')"],
        cwd: root,
        env: {},
      },
      () => {},
      [],
      deadline,
    )
    try {
      await eventually(async () => owners(await listeners(), port).some((v) => v.pid === m.main))
      await eventually(async () => !m.alive)
      await stopManaged(m, port)
      assert.ok(Date.now() >= deadline)
      assert.ok(!(await ps()).has(m.main))
    } finally {
      if (m.child.connected) await stopManaged(m)
    }
  },
)
test(
  'Falha abrupta do supervisor libera o grupo próprio e a reconciliação não assume PIDs',
  darwin,
  async (t) => {
    const { root, home, env } = await testRoot(t)
    const cli = resolve('worker/cli.js')
    const status = () =>
      JSON.parse(
        execFileSync(process.execPath, [cli, 'supervisor', 'status'], { cwd: root, env, timeout: 9000 }),
      ).result
    const call = (op, ...args) => {
      const result = JSON.parse(
        execFileSync(process.execPath, [cli, op, ...args], { cwd: root, env, timeout: 17000 }),
      )
      assert.equal(result.ok, true)
      return result.result
    }
    const file = resolve('worker/supervisor.js')
    let sp, done
    const start = async () => {
      sp = spawn(process.execPath, [file, '--foreground'], { env, cwd: root, stdio: 'ignore' })
      done = once(sp, 'exit')
      await eventually(async () => status()?.active.pid === sp.pid)
    }
    const end = async (signal) => {
      if (sp && !sp.signalCode && sp.exitCode === null) sp.kill(signal)
      await done
    }
    const lease = await localPort(0),
      port = lease.port
    await lease.release()
    await writeFile(
      join(root, 'app.mjs'),
      "import {spawn} from 'node:child_process';import {createServer} from 'node:net';spawn(process.execPath,['-e','setInterval(()=>{},2000)']);createServer().listen(+process.env.PORT,'127.0.0.1')",
    )
    const config = {
      version: 1,
      recipes: [
        {
          id: 'probe',
          runtime: 'node',
          dir: '.',
          environment: 'test',
          needs: [],
          compose: [],
          health: { type: 'tcp' },
          port: { mode: 'env', value: port, key: 'PORT' },
          entry: { kind: 'file', path: 'app.mjs' },
        },
      ],
      resources: [],
      databases: [],
    }
    const change = (action, ...args) =>
      JSON.parse(
        execFileSync(process.execPath, [cli, action, '--stdin', ...args], {
          env,
          cwd: root,
          input: JSON.stringify(config),
        }),
      ).result
    const { revision, confirm } = change('diff')
    change('apply', '--expected', revision, '--confirm', confirm)
    const launchApp = () => {
      const { plan } = call('plan', '--recipe', 'probe')
      return call('start', '--recipe', 'probe', '--confirm', plan.confirm, '--request', plan.request).run
    }
    try {
      await start()
      assert.equal(
        (await stat(join(home, 'Library', 'Application Support', 'Doca', 'control.sock'))).mode & 511,
        384,
      )
      const run = launchApp()
      assert.equal(run.status, 'ready')
      const members = [...(await ps()).values()].filter((p) => p.group === run.identity.group)
      assert.ok(members.length >= 3)
      await end('SIGKILL')
      await eventually(async () => !(await ps()).has(run.identity.pid))
      const after = await ps()
      for (const p of members) assert.equal(after.has(p.pid), false)
      assert.equal(owners(await listeners(), run.port).length, 0)
      await start()
      const recovered = call('get', '--run', run.id).run
      assert.equal(recovered.status, 'interrupted')
      assert.equal(owners(await listeners(), run.port).length, 0)
      const next = launchApp()
      assert.equal(next.status, 'ready')
      assert.notEqual(next.id, run.id)
      assert.equal(call('stop', '--run', next.id).run.status, 'stopped')
      assert.equal(owners(await listeners(), next.port).length, 0)
      t.diagnostic(
        'Recuperação de ' + run.id + ' • ' + members.length + ' processos saíram. Início manual ' + next.id,
      )
    } finally {
      await end('SIGTERM')
    }
  },
)

test(
  'Bloqueios do histórico e do supervisor sobrevivem à concorrência e são liberados após queda',
  darwin,
  async (t) => {
    const { home, root, env } = await testRoot(t)
    const dir = join(home, 'Library', 'Application Support', 'Doca')
    const module = asModule('storage')
    const script = (body) =>
      'import {privateLock,atomic,revision,statePath} from ' +
      module +
      ";import assert from 'node:assert/strict';" +
      body
    const check = (body) =>
      execFileSync(process.execPath, ['--input-type=module', '-e', script(body)], {
        env,
        cwd: root,
        timeout: 7000,
      })
    const victim = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        script(
          "const a=await privateLock('supervisor'),b=await privateLock('ledger');process.send('locked');setInterval(()=>assert.ok(a.fd>=0 && b.fd>=0),500)",
        ),
      ],
      { env, cwd: root, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
    )
    const exit = once(victim, 'exit')
    try {
      const event = await Promise.race([once(victim, 'message'), exit])
      assert.equal(event[0], 'locked')
      check(
        "await assert.rejects(privateLock('supervisor'),{code:'conflict'}); await assert.rejects(atomic(statePath('runs.json'),'{}','absent'),{code:'conflict'})",
      )
      await assert.rejects(access(join(dir, 'runs.json')), { code: 'ENOENT' })
    } finally {
      if (!victim.signalCode && victim.exitCode === null) victim.kill('SIGKILL')
      await exit
    }
    check(
      "const a=await privateLock('supervisor');await atomic(statePath('runs.json'),'{}','absent');await a.close()",
    )
    assert.equal(await readFile(join(dir, 'runs.json'), 'utf8'), '{}')
    const protectedPath = join(dir, 'locks', 'ledger.lock')
    await writeFile(protectedPath, 'unrelated')
    check("await assert.rejects(atomic(statePath('runs.json'),'new',revision('{}')),{code:'unsafe_path'})")
    assert.equal(await readFile(protectedPath, 'utf8'), 'unrelated')
    assert.equal(await readFile(join(dir, 'runs.json'), 'utf8'), '{}')
  },
)

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile, realpath, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { once } from 'node:events'
import { collect, associate } from '../worker/inventory.js'
import { readProcesses } from '../worker/processes.js'
import { visible } from '../worker/model.js'
import { program } from '../worker/tools.js'

test(
  'Inventário real • dois checkouts, pai, filho, Python, tarefa, escuta externa e saída',
  { skip: process.platform !== 'darwin', timeout: 50000 },
  async (t) => {
    const python = await program('python3')
    if (!python) return t.skip('Python 3 indisponível')
    const base = await realpath(await mkdtemp(join(tmpdir(), 'doca-inventory-')))
    const parent = join(base, 'project')
    await mkdir(parent)
    const main = join(parent, 'main'),
      linked = join(base, 'linked'),
      outside = join(base, 'outside')
    const children = []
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
        { cwd: base, stdio: 'ignore' },
      )
    async function stop(child) {
      if (child.exitCode !== null || child.signalCode) return
      const done = once(child, 'exit')
      child.kill('SIGTERM')
      await done
    }
    function start(cwd, exe, args) {
      const p = spawn(exe, args, {
        cwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: process.env.PATH, HOME: base },
      })
      children.push(p)
      return p
    }
    const read = async (p) =>
      String((await once(p.stdout, 'data', { signal: AbortSignal.timeout(6000) }))[0]).trim()
    try {
      await mkdir(outside)
      git('init', '-b', 'trunk', main)
      await writeFile(
        join(main, 'child.mjs'),
        "import net from 'node:net'\nconst s=net.createServer(c=>c.end()).listen(0,'127.0.0.1',()=>console.log(s.address().port))",
      )
      await writeFile(
        join(main, 'parent.mjs'),
        "import {spawn} from 'node:child_process'\nconst child=spawn(process.execPath,['child.mjs'],{stdio:'inherit'})\nprocess.on('SIGTERM',()=>child.kill('SIGTERM'))\nchild.on('exit',()=>process.exit(0))",
      )
      git('-C', main, 'add', 'child.mjs', 'parent.mjs')
      git('-C', main, 'commit', '-m', 'Test')
      git('-C', main, 'worktree', 'add', '-b', 'experiment', linked)
      const node = start(main, process.execPath, ['parent.mjs'])
      const nodePort = await read(node)
      const py = start(linked, python, [
        '-u',
        '-c',
        'from http.server import HTTPServer,BaseHTTPRequestHandler\ns=HTTPServer(("127.0.0.1",0),BaseHTTPRequestHandler)\nprint(s.server_port)\ns.serve_forever()',
      ])
      const pyPort = await read(py)
      const worker = start(linked, process.execPath, ['-e', 'setTimeout(()=>{},35000)'])
      const external = start(outside, process.execPath, [join(main, 'child.mjs')])
      const outPort = await read(external)
      const source = {
        workspaces: async () => ({
          workspaces: [main, linked].map((path, i) => ({
            path,
            id: 'w' + i,
            hostId: 'local',
            kind: 'worktree',
            name: 'one',
            projectId: 'same',
            branch: null,
          })),
          truncated: false,
        }),
        projects: async () => ({ projects: [], truncated: false }),
        terminals: async () => ({ terminals: [], truncated: false }),
        agents: async () => ({ agents: [] }),
      }
      const snapshot = await collect(source, AbortSignal.timeout(15000))
      const group = (p) => snapshot.groups.find((g) => g.processes.some((x) => x.pid === p.pid))
      const owns = (g, port) => g.processes.some((p) => p.listeners.includes('127.0.0.1:' + port))
      assert.equal(group(node).processes.length, 2)
      assert.ok(owns(group(node), nodePort))
      assert.equal(group(node).git.branch, 'trunk')
      assert.equal(group(py).git.branch, 'experiment')
      const folder = {
        id: 'folder',
        kind: 'folder',
        projectId: 'main-folder',
        path: parent,
        exists: true,
        local: true,
      }
      const related = associate(group(py).cwd, group(py).git, [folder])
      assert.ok(visible(related, 'project', folder))
      assert.equal(visible(related, 'workspace', folder), false)
      assert.ok(owns(group(py), pyPort))
      assert.equal(group(worker).processes[0].listeners.length, 0)
      assert.equal(group(worker).cwd, linked)
      assert.ok(visible(group(py), 'project', snapshot.workspaces[0]))
      assert.equal(visible(group(py), 'workspace', snapshot.workspaces[0]), false)
      assert.ok(visible(group(external), 'unlinked'))
      assert.ok(owns(group(external), outPort))
      const pids = [node, py, worker, external].flatMap((p) => group(p).processes.map((x) => x.pid))
      t.diagnostic(
        'PIDs descartáveis ' + pids.join(', ') + ' • portas ' + [nodePort, pyPort, outPort].join(', '),
      )
      await stop(external)
      const after = await collect(source, AbortSignal.timeout(15000))
      assert.equal(
        after.groups.some((g) => g.processes.some((x) => x.pid === external.pid)),
        false,
      )
      assert.ok(after.groups.some((g) => owns(g, nodePort)))
      await Promise.all(children.map(stop))
      await pause(150)
      const { table, rows } = await readProcesses([])
      assert.equal(
        pids.some((pid) => table.has(pid)),
        false,
      )
      assert.equal(
        rows.some((r) => r.listeners.some((v) => [nodePort, pyPort, outPort].includes(v.split(':').at(-1)))),
        false,
      )
    } finally {
      await Promise.allSettled(children.map(stop))
      await rm(base, { recursive: true, force: true })
    }
  },
)

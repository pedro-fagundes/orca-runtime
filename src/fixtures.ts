import { clock } from './model.ts'
import type {
  Container,
  Process,
  Profile,
  Recipe,
  Run,
  Scenario,
  Snapshot,
  Tunnel,
  Worktree,
} from './model.ts'

export const minute = 60_000
const root = '/Users/demo/Workspace'

const worktrees: Worktree[] = [
  {
    id: 'main',
    project: 'Aurora',
    repo: 'aurora',
    path: root + '/aurora',
    branch: 'main',
    commit: 'e34bc71',
  },
  {
    id: 'cotacao',
    project: 'Aurora',
    repo: 'aurora',
    path: root + '/aurora-cotacao',
    branch: 'feat/cotacao',
    commit: 'c7a42fb',
  },
  {
    id: 'pricing',
    project: 'Aurora',
    repo: 'aurora',
    path: root + '/aurora-pricing',
    branch: 'fix/arredondamento',
    commit: 'fed119a',
  },
  {
    id: 'boreal',
    project: 'Boreal',
    repo: 'boreal',
    path: root + '/boreal',
    branch: 'main',
    commit: 'a80c2de',
  },
  {
    id: 'sync',
    project: 'Boreal',
    repo: 'boreal',
    path: root + '/boreal-sync',
    branch: 'feat/sync',
    commit: '5cb282a',
  },
  { id: 'scripts', project: 'Boreal', repo: 'utilitários', path: root + '/scripts', branch: '', commit: '' },
]

const recipes: Recipe[] = [
  {
    id: 'api',
    name: 'Aurora API',
    runtime: 'Node.js',
    version: '22.16.0',
    command: 'npm run dev:api',
    port: 3000,
    source: 'package.json',
    projects: ['Aurora'],
  },
  {
    id: 'web',
    name: 'Aurora Web',
    runtime: 'Node.js',
    version: '22.16.0',
    command: 'npm run dev:web',
    port: 5173,
    source: 'package.json',
    projects: ['Aurora'],
  },
  {
    id: 'jobs',
    name: 'Aurora Jobs',
    runtime: 'Node.js',
    version: '22.16.0',
    command: 'npm run jobs',
    source: 'package.json',
    projects: ['Aurora'],
  },
  {
    id: 'worker',
    name: 'Boreal Worker',
    runtime: 'Python',
    version: '3.12.8',
    command: 'uv run python -m boreal.worker',
    source: 'pyproject.toml',
    projects: ['Boreal'],
  },
  {
    id: 'boreal-api',
    name: 'Boreal API',
    runtime: 'Python',
    version: '3.12.8',
    command: 'uv run fastapi dev',
    port: 8000,
    fixed: true,
    source: 'pyproject.toml',
    projects: ['Boreal'],
  },
  {
    id: 'tests',
    name: 'Testes',
    runtime: 'Node.js',
    version: '22.16.0',
    command: 'npm run test:watch',
    source: 'package.json',
    projects: ['Aurora'],
  },
  {
    id: 'pytest',
    name: 'Testes Python',
    runtime: 'Python',
    version: '3.12.8',
    command: 'uv run pytest -f',
    source: 'pyproject.toml',
    projects: ['Boreal'],
  },
  {
    id: 'script',
    name: 'Importação',
    runtime: 'Python',
    version: '3.12.8',
    command: 'python3 importar.py',
    source: 'README.md',
    projects: ['Boreal'],
  },
]

const containers: Container[] = [
  {
    id: 'pg',
    name: 'aurora-postgres-1',
    image: 'postgres:16',
    context: 'orbstack',
    compose: 'aurora',
    worktree: 'main',
    running: true,
    health: 'Saudável',
    shared: true,
    ports: [{ host: 5433, internal: 5432 }],
  },
  {
    id: 'cache',
    name: 'aurora-redis-1',
    image: 'redis:7-alpine',
    context: 'orbstack',
    compose: 'aurora',
    worktree: 'main',
    running: true,
    health: 'Saudável',
    shared: true,
    ports: [{ internal: 6379 }],
  },
  {
    id: 'pg-test',
    name: 'boreal-postgres-test',
    image: 'postgres:17',
    context: 'orbstack',
    compose: 'boreal-test',
    worktree: 'boreal',
    running: true,
    health: 'Saudável',
    shared: false,
    ports: [{ host: 5434, internal: 5432 }],
  },
  {
    id: 'broker',
    name: 'boreal-rabbitmq-1',
    image: 'rabbitmq:4-management',
    context: 'orbstack',
    compose: 'boreal-test',
    worktree: 'boreal',
    running: true,
    health: 'Saudável',
    shared: true,
    ports: [{ host: 15672, internal: 15672 }, { internal: 5672 }],
  },
  {
    id: 'pg-old',
    name: 'cotacao-postgres-1',
    image: 'postgres:15',
    context: 'orbstack',
    compose: 'aurora-cotacao',
    worktree: 'cotacao',
    running: false,
    health: 'Parado',
    shared: true,
    ports: [{ host: 5435, internal: 5432 }],
  },
  {
    id: 'redis',
    name: 'cotacao-redis-1',
    image: 'redis:7-alpine',
    context: 'orbstack',
    compose: 'aurora-cotacao',
    worktree: 'cotacao',
    running: false,
    health: 'Parado',
    shared: false,
    ports: [{ host: 6379, internal: 6379 }],
  },
]

/** The wrapper owns its descendant tree, but only the leaf is a listener. */
export function processTree(r: Run, pid: number): Process[] {
  const start = r.started
  const proc = (name: string, index: number, ppid: number, port?: number) => ({
    pid: pid + index,
    name,
    ppid,
    start,
    port,
  })
  if (!r.managed) {
    return [proc(r.runtime === 'Node.js' ? 'node' : 'python3', 0, r.origin === 'IA' ? 2050 : 1830, r.port)]
  }
  if (r.runtime === 'Python') {
    return [proc('uv', 0, 1450), proc('python3', 1, pid, r.port)]
  }
  const processes = [proc('npm', 0, 1450), proc('node', 1, pid, r.port)]
  if (r.recipe === 'web') processes.push(proc('esbuild', 2, pid + 1))
  if (r.recipe === 'api') processes.push(proc('node:worker', 2, pid + 1))
  return processes
}

export function fixtures(scenario: Scenario = 'Dia normal', now = Date.now()): Snapshot {
  const devUntil =
    now + (scenario === 'Credencial expirada' ? -1 : scenario === 'Credencial expirando' ? 2 : 8) * minute
  const ssoUntil = now + 165 * minute
  const separate = scenario === 'Acessos separados'
  const fullUntil = now + 55 * minute
  const dbUntil = now + 5 * minute
  const profiles: Profile[] = [
    {
      id: 'dev',
      name: 'aurora-dev',
      type: 'STS',
      version: 3,
      account: '1111 2222 3333',
      role: 'AuroraDeveloper',
      expires: devUntil,
      validated: now - 52 * minute,
    },
    {
      id: 'sso',
      name: 'boreal-sso',
      type: 'SSO',
      version: 5,
      account: '4444 5555 6666',
      role: 'BorealEngineer',
      expires: ssoUntil,
      validated: now - 15 * minute,
    },
    {
      id: 'manual',
      name: 'sandbox-sts',
      type: 'STS',
      version: 1,
      account: '7777 8888 9999',
      role: 'SandboxTest',
      validated: now - 7 * minute,
    },
    {
      id: 'legacy',
      name: 'aurora-local',
      type: 'Longa duração',
      version: 2,
      account: '1111 2222 3333',
      role: 'AuroraLocal',
      validated: now - 14 * minute,
    },
    {
      id: 'vpn',
      name: 'boreal-vpn',
      type: 'Desconhecida',
      version: 1,
      account: '4444 5555 6666',
      role: 'BorealReadOnly',
      unavailable: true,
    },
    {
      id: 'hml',
      name: 'aurora-hml',
      type: 'SSO',
      version: 4,
      account: '1111 2222 3333',
      role: 'AuroraQA',
      renew: true,
    },
    {
      id: 'full',
      scope: 'AWS',
      name: 'aurora-full',
      type: 'STS',
      version: 6,
      account: '1111 2222 3333',
      role: 'AuroraFullAccess',
      expires: fullUntil,
      validated: now - 5 * minute,
    },
    {
      id: 'db',
      scope: 'Banco',
      name: 'aurora-db',
      type: 'STS',
      version: 2,
      account: '1111 2222 3333',
      role: 'AuroraDatabase',
      expires: dbUntil,
      validated: now - 15 * minute,
    },
  ]
  const tunnels: Tunnel[] = [
    {
      id: 'ssm',
      name: 'Aurora Develop',
      type: 'SSM',
      port: 15432,
      target: 'db.dev.aurora.example:5432',
      profile: 'dev',
      profileVersion: 3,
      deadline: devUntil,
      connected: true,
      reachable: true,
      managed: true,
    },
    {
      id: 'ssh',
      name: 'Boreal Homologação',
      type: 'SSH',
      port: 25432,
      target: 'db.hml.boreal.example:5432',
      profile: 'sso',
      profileVersion: 5,
      deadline: ssoUntil,
      connected: false,
      reachable: false,
      managed: true,
    },
  ]
  const runs: Run[] = []
  function add(
    id: string,
    recipe: string,
    wt: string | undefined,
    age: number,
    pid: number,
    cpu: number,
    memory: number,
    props: Partial<Run>,
  ) {
    const cfg = recipes.find((r) => r.id === recipe)!
    const started = now - age * minute
    const tree = worktrees.find((w) => w.id === wt)
    const run: Run = {
      id,
      recipe,
      worktree: wt,
      name: cfg.name,
      runtime: cfg.runtime,
      version: cfg.version,
      command: cfg.command,
      path: tree?.path ?? '',
      env: 'Local',
      state: 'Pronto',
      origin: 'Painel',
      managed: true,
      port: cfg.port,
      started,
      cpu,
      memory,
      processes: [],
      db: 'none',
      deps: [],
      logs: [],
      ...props,
    }
    if (run.state !== 'Parado') {
      run.processes = processTree(run, pid)
      run.logs = run.managed
        ? [
            clock(started) + '  ' + run.command,
            clock(started + 320) + '  ' + run.runtime + ' ' + run.version + ' · ' + run.env,
            clock(started + 540) +
              '  ' +
              (run.tunnel
                ? 'Túnel SSM conectado'
                : run.container
                  ? 'PostgreSQL disponível'
                  : 'Dependências verificadas'),
            clock(started + 750) +
              '  ' +
              (run.port ? 'Servidor ouvindo em 127.0.0.1:' + run.port : 'Consumidor de filas ativo'),
            clock(started + 960) + '  ' + (run.port ? 'GET /health 200 OK' : 'Worker pronto'),
            clock(now - 48000) +
              '  ' +
              (run.port ? 'GET /health 200 OK · 12 ms' : 'Fila processada · 4 tarefas'),
          ]
        : [clock(started) + '  Processo externo detectado · saída indisponível']
    }
    runs.push(run)
  }
  add('local', 'api', 'main', 129, 42810, 2.4, 184, { db: 'stack', container: 'pg' })
  add('remote', 'api', 'cotacao', 43, 43570, 4.7, 226, {
    env: 'Develop remoto',
    port: 3001,
    db: 'remote',
    tunnel: 'ssm',
    profile: 'dev',
    profileVersion: 3,
    deadline: devUntil,
  })
  add('web', 'web', 'cotacao', 42, 43590, 1.8, 157, {
    env: 'Develop remoto',
    port: 5174,
    db: 'none',
    profile: 'dev',
    profileVersion: 3,
    deadline: devUntil,
    deps: ['remote'],
  })
  add('worker', 'worker', 'boreal', 86, 42980, 3.1, 96, { origin: 'IA', db: 'stack', container: 'pg' })
  add('boreal-api', 'boreal-api', 'boreal', 27, 44110, 0.8, 115, {
    env: 'Teste',
    db: 'test',
    container: 'pg-test',
  })
  add('jobs', 'jobs', 'main', 242, 0, 0, 0, {
    state: 'Parado',
    db: 'stack',
    container: 'pg',
    logs: [clock(now - 189 * minute) + '  Encerramento concluído'],
  })
  add('vite', 'web', undefined, 18, 44671, 0.7, 92, {
    name: 'Vite Dev Server',
    origin: 'Terminal',
    command: 'node vite.js',
    state: 'Observado',
    managed: false,
    path: root + '/aurora/playground',
    suggestion: 'main',
    confidence: 'Alta',
  })
  add('utility', 'script', undefined, 14, 44852, 0.3, 34, {
    name: 'Python Utility',
    origin: 'Desconhecida',
    command: 'python3 catalog.py',
    state: 'Observado',
    managed: false,
    path: root + '/tools/import',
    suggestion: 'boreal',
    confidence: 'Baixa',
  })
  ;['Agent Host', 'MCP Git', 'MCP Browser', 'MCP Files', 'Language Server', 'Agent Tools'].forEach(
    (name, i) => {
      add('tool-' + i, i === 3 ? 'script' : 'jobs', undefined, 90 + i, 2100 + i, 0.1, 24 + i * 4, {
        name,
        origin: 'IA',
        state: 'Observado',
        managed: false,
        tool: true,
        command: i === 3 ? 'python3 files.py' : 'node server.js',
        path: '/Users/demo/.tools/ai/' + i,
        port: i === 2 ? 9229 : undefined,
      })
    },
  )
  if (scenario === 'Processo sem vínculo')
    add('external', 'api', undefined, 2, 45003, 1.2, 102, {
      name: 'Node Preview',
      origin: 'IA',
      state: 'Observado',
      managed: false,
      command: 'node preview.js',
      path: root + '/aurora-cotacao/demo',
      port: 4100,
      suggestion: 'cotacao',
      confidence: 'Alta',
    })
  if (separate) {
    Object.assign(tunnels[0], { profile: 'db', profileVersion: 2, deadline: dbUntil })
    for (const r of runs.filter((r) => r.id === 'remote' || r.id === 'web'))
      Object.assign(r, { profile: 'full', profileVersion: 6, deadline: fullUntil })
    Object.assign(runs.find((r) => r.id === 'remote')!, {
      databaseProfile: 'db',
      databaseVersion: 2,
      databaseDeadline: dbUntil,
    })
    add('aws-jobs', 'jobs', 'pricing', 4, 45230, 0.8, 88, {
      name: 'Aurora Sync',
      env: 'Develop remoto',
      profile: 'full',
      profileVersion: 6,
      deadline: fullUntil,
      db: 'none',
      origin: 'IA',
    })
  }
  return {
    now,
    scenario,
    docker: scenario !== 'Docker indisponível',
    strict: true,
    paused: false,
    lastScan: now,
    runs,
    profiles,
    tunnels,
    worktrees: structuredClone(worktrees),
    recipes: structuredClone(recipes),
    containers: structuredClone(containers),
    events: [
      {
        time: now - 12000,
        runId: 'remote',
        message: separate
          ? 'aurora-db · v2 expira em 5 min. A API e a web dependem do banco.'
          : 'aurora-dev · v3 perto do vencimento. Duas execuções dependentes.',
        level: 'warning',
      },
      ...runs
        .filter((r) => !r.tool)
        .map((r) => ({
          time: r.started,
          message: r.name + ' · ' + (r.managed ? r.state : 'Processo externo detectado'),
          runId: r.id,
          level: 'info' as const,
        }))
        .sort((a, b) => b.time - a.time),
    ],
  }
}

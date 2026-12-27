import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as Tooltip from '@radix-ui/react-tooltip'
import {
  Play,
  Pause,
  Sun,
  Moon,
  RefreshCw,
  PanelLeft,
  PanelRightOpen,
  PanelRightClose,
  Settings2,
  Activity,
  ChevronDown,
  ChevronRight,
  Clock3,
  AlertTriangle,
  RotateCcw,
  FlaskConical,
  ShieldCheck,
  Box,
  Check,
  TimerOff,
  Link2,
  Copy,
  Menu,
  Database,
  X,
  CloudMoon,
  History,
} from 'lucide-react'
import './base.css'
import { Agents } from './Agents'
import { resetConfigs } from './agent-config'
import { priority, affectedBy } from './leases'
import { Impact } from './Impact'
import { bridge, blocked, useRuntime } from './bridge'
import { type Run, type Page, type Scenario, type LaunchSeed, alive, clock, remaining } from './model'
import {
  type Controls,
  Logo,
  SearchField,
  check,
  usePref,
  endpoint,
  matches,
  pages,
  scenarios,
  seedFrom,
  RuntimeIcon,
} from './shared'
import { Modal, Item, Pop, IconButton, Badge, ToastView, copyText, toast, Status } from './ui'
import { Overview, type Filters } from './Overview'
import { EventList } from './Dock'
import { Launch } from './Launch'
import { Resources, Renew } from './Resources'
import { Projects, Inbox } from './Explore'
import './layout.css'
import './overview.css'

// Orca owns its window chrome and the light/dark classes inside the isolated frame.
const inOrca = 'orca' in window

type ScenarioProps = { choose: (s: Scenario, reset?: boolean) => void; c: Controls }
function Demo({ choose, c }: ScenarioProps) {
  const { s } = c
  const split = s.scenario === 'Acessos separados'
  return (
    <Pop
      width={297}
      trigger={
        <button
          className="demo-btn"
          aria-label="Demonstração e cenários"
          title="Cenários e relógio de demonstração"
        >
          <FlaskConical />
          <span>{inOrca ? 'Demonstração' : 'Demo'}</span>
          <i>·</i>
          <strong>{s.scenario}</strong>
          <ChevronDown />
        </button>
      }
    >
      <div className="menu-head row between">
        <b>Relógio da demonstração</b>
        <span>{clock(s.now)} BRT</span>
      </div>
      <Item
        onClick={() => {
          bridge.advance(5)
          toast('O relógio avançou 5 minutos.', 'info')
        }}
      >
        <Clock3 />
        Avançar 5 minutos
      </Item>
      <Item
        onClick={() => {
          bridge.expire(split ? 'db' : 'dev')
          toast(split ? 'Acesso ao banco expirado.' : 'Sessão aurora-dev expirada.', 'info')
        }}
      >
        <TimerOff />
        Expirar agora · {split ? 'aurora-db' : 'aurora-dev'}
      </Item>
      {split && (
        <Item
          onClick={() => {
            bridge.expire('full')
            toast('Sessão aurora-full expirada.', 'info')
          }}
        >
          <TimerOff />
          Expirar agora · aurora-full
        </Item>
      )}
      <Item
        onClick={() => {
          bridge.advance(15, true)
          toast('Retorno do repouso após 15 minutos.', 'info')
        }}
      >
        <CloudMoon />
        Simular retorno do repouso
      </Item>
      <hr />
      <div className="menu-head">Cenários · reiniciam os dados simulados</div>
      {scenarios.map((scene) => (
        <Item key={scene} className="scene-item" onClick={() => choose(scene)}>
          <span>{scene}</span>
          {scene === s.scenario && <Check />}
        </Item>
      ))}
      <hr />
      <Item onClick={() => choose('Dia normal', true)}>
        <RotateCcw />
        Restaurar demonstração
      </Item>
    </Pop>
  )
}
function LinkModal({ r, c, close }: { r: Run; c: Controls; close: () => void }) {
  const [id, set] = useState(r.worktree || r.suggestion || '')
  const wt = c.s.worktrees.find((w) => w.id === id)
  return (
    <Modal
      title="Vincular a projeto e worktree"
      onClose={close}
      footer={
        <>
          <button className="btn ghost" onClick={close}>
            Cancelar
          </button>
          <button
            className="btn primary"
            disabled={!id}
            title={!id ? 'Escolha um worktree' : ''}
            onClick={() => {
              if (
                check(bridge.linkObservedProcess(r.id, id), 'Vínculo criado. O processo continua observado.')
              ) {
                close()
                c.openRun(r.id, 'Resumo')
              }
            }}
          >
            <Link2 />
            Vincular
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="row">
          <RuntimeIcon r={r} />
          <b>{r.name}</b>
          <span className="mono">PID {r.processes[0]?.pid}</span>
          <Status state={r.state} />
        </div>
        <div className="mono muted break-all">{r.path}</div>
        <label>
          Projeto
          <select
            value={wt?.project || ''}
            onChange={(e) => set(c.s.worktrees.find((w) => w.project === e.target.value)?.id || '')}
          >
            {[...new Set(c.s.worktrees.map((w) => w.project))].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Worktree ou pasta
          <select value={id} onChange={(e) => set(e.target.value)}>
            {c.s.worktrees
              .filter((w) => w.project === wt?.project)
              .map((w) => (
                <option value={w.id} key={w.id}>
                  {w.branch || 'Sem Git'} · {w.repo}
                </option>
              ))}
          </select>
        </label>
        <div className="mono break-all">{wt?.path}</div>
        <p className="notice">
          <ShieldCheck />O processo continua somente observado. O vínculo mantém o diretório, as credenciais e
          o controle no terminal de origem.
        </p>
      </div>
    </Modal>
  )
}
type Detail = { r: Run; mode: 'stop' | 'takeover' | 'tree' | 'source' | 'preview' | 'restart' }
function ActionModal({
  c,
  detail,
  close,
  perform,
}: {
  c: Controls
  detail: Detail
  close: () => void
  perform: (r: Run, op: 'stop' | 'restart') => void
}) {
  const { r, mode } = detail
  const related = c.s.runs.filter((z) => alive(z) && z.deps.includes(r.id))
  const w = c.s.worktrees.find((w) => w.id === r.worktree)
  const inUse = c.s.runs.filter(
    (z) => alive(z) && z.container === r.container && r.container && z.id !== r.id,
  )
  const [path, setPath] = useState('/')
  const title = {
    stop: 'Parar execução',
    restart: 'Reiniciar execução',
    takeover: 'Controle de processo externo',
    tree: 'Pasta de origem',
    source: 'Terminal de origem',
    preview: 'Prévia do endpoint',
  }[mode]
  const confirm = mode === 'stop' || mode === 'restart'
  return (
    <Modal
      title={title}
      width={530}
      onClose={close}
      footer={
        <>
          <button className="btn ghost" onClick={close}>
            {confirm ? 'Cancelar' : 'Fechar'}
          </button>
          {confirm && (
            <button
              className={'btn ' + (mode === 'stop' ? 'danger' : 'primary')}
              onClick={() => {
                close()
                perform(r, mode)
              }}
            >
              {mode === 'stop' ? 'Parar execução' : 'Reiniciar'}
            </button>
          )}
          {mode === 'takeover' && !r.tool && (
            <button
              className="btn primary"
              onClick={() => {
                close()
                c.launch({ worktree: r.worktree || r.suggestion, recipe: r.recipe })
              }}
            >
              Executar pela receita
            </button>
          )}
          {mode === 'preview' && (
            <button className="btn" onClick={() => copyText(endpoint(r), 'Endpoint copiado', r.id)}>
              <Copy />
              Copiar endpoint
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="row">
          <RuntimeIcon r={r} />
          <b>{r.name}</b>
          {r.port && <span className="mono">:{r.port}</span>}
          <Badge>{w?.branch || r.origin}</Badge>
        </div>
        {confirm && (
          <>
            <p>
              {mode === 'stop' ? 'Serão encerrados' : 'Serão reiniciados'} apenas os {r.processes.length}{' '}
              processos desta execução{r.port ? ' na porta ' + r.port : ''}.
            </p>
            {!!related.length && (
              <p className="notice warn">
                <AlertTriangle />
                {related.map((x) => x.name).join(', ')} depende desta execução e poderá ficar em estado
                degradado.
              </p>
            )}
            {r.container && (
              <p className="notice">
                <Database />O banco local e o volume serão preservados.{' '}
                {inUse.length ? 'Em uso por ' + inUse.map((x) => x.name).join(', ') + '.' : ''}
              </p>
            )}
            {r.tunnel && (
              <p className="muted">O túnel será fechado quando o último serviço conectado parar.</p>
            )}
          </>
        )}
        {mode === 'takeover' && (
          <>
            <p>
              O painel detectou o processo depois do início. Vinculá-lo não transfere o controle do terminal,
              dos processos filhos nem das credenciais.
            </p>
            <p className="notice">
              {r.tool
                ? 'Este processo pertence à infraestrutura do agente. Use a ferramenta de origem para gerenciá-lo.'
                : 'Para gerenciar uma nova instância, encerre a anterior no terminal de origem ou escolha outra porta. Confira a receita antes de iniciar.'}
            </p>
          </>
        )}
        {mode === 'source' && (
          <>
            <Badge tone="blue">Simulação · somente leitura</Badge>
            <pre className="terminal">
              {r.path}
              {'\n'}$ {r.command}
              {'\n\n'}
              {r.logs.slice(-4).join('\n')}
            </pre>
            <button className="btn" onClick={() => copyText(r.command, 'Comando de execução copiado', r.id)}>
              <Copy />
              Copiar comando de execução
            </button>
          </>
        )}
        {mode === 'tree' && (
          <>
            <p className="mono break-all">{r.path}</p>
            <p className="muted">
              {w ? [w.project, w.repo, w.commit].filter(Boolean).join(' · ') : 'Processo sem vínculo'}
            </p>
            <div className="row flex-wrap">
              <button className="btn" onClick={() => copyText(r.path, 'Caminho copiado', r.id)}>
                <Copy />
                Copiar caminho
              </button>
              {w && (
                <button
                  className="btn"
                  onClick={() => {
                    close()
                    c.go('Projetos')
                  }}
                >
                  Ver projetos
                </button>
              )}
            </div>
          </>
        )}
        {mode === 'preview' && (
          <>
            <p className="notice">Resposta simulada. Nenhuma conexão com o seu Mac.</p>
            <div className="row">
              <span className="mono">{endpoint(r)}</span>
              <select
                aria-label="Caminho do endpoint"
                value={path}
                onChange={(e) => {
                  setPath(e.target.value)
                  bridge.record('Prévia de ' + e.target.value, r.id)
                }}
              >
                <option>/</option>
                <option>/health</option>
              </select>
            </div>
            <pre className="terminal">
              {!alive(r)
                ? 'Sem conexão · execução encerrada'
                : r.state === 'Degradado'
                  ? 'HTTP 503 · Serviço indisponível'
                  : r.state === 'Observado'
                    ? 'Listener detectado · prontidão não verificada'
                    : r.state !== 'Pronto'
                      ? 'Prontidão não confirmada'
                      : 'HTTP 200 OK\n\n' +
                        JSON.stringify(
                          path === '/'
                            ? { service: r.name, branch: w?.branch, environment: r.env }
                            : { status: 'ok', uptime: Math.floor((c.s.now - r.started) / 1000) },
                          null,
                          2,
                        )}
            </pre>
          </>
        )}
      </div>
    </Modal>
  )
}
function App() {
  const s = useRuntime()
  const [root, setRoot] = useState('main')
  const [page, pageSet] = useState<Page>('Visão geral')
  const [small, setSmall] = useState(false)
  const [theme, setTheme] = usePref('theme', 'dark')
  const [collapsed, collapse] = usePref('collapse', false)
  const [drawer, showDrawer] = useState(false)
  const [query, setQuery] = useState('')
  const [filters, setFilters] = usePref<Filters>('filters', {})
  useEffect(() => {
    if (filters.Worktree && !s.worktrees.some((w) => w.id === filters.Worktree)) {
      setFilters((prev) => ({ ...prev, Worktree: '' }))
    }
  }, [s.worktrees, filters.Worktree])
  const [sel, select] = useState<string | undefined>('remote')
  const [tab, tabs] = useState('Logs')
  const [seed, launch] = useState<LaunchSeed>()
  const [renew, update] = useState<string>()
  const [impact, setImpact] = useState<Run>()
  const [prefs, settings] = useState(false)
  const [linkTo, link] = useState<Run>()
  const [detail, details] = useState<Detail>()
  const [scanning, scan] = useState(false)
  const [epoch, reload] = useState(0)
  const [mobile, isMobile] = useState(window.innerWidth <= 760)
  const narrow = mobile || small
  const live = s.runs.filter((r) => !r.tool && alive(r))
  const unassigned = s.runs.filter((r) => !r.tool && !r.ignored && !r.worktree)
  const active = live.filter((r) => r.managed)

  const upcoming = s.runs
    .map((o) => ({ ...o, ...priority(s, o) }))
    .filter(
      (r) =>
        r.profile &&
        r.deadline &&
        r.deadline - s.now <= 10 * 60000 &&
        (alive(r) || r.state === 'Aguardando credencial'),
    )
    .sort((a, b) => a.deadline! - b.deadline!)
  const warning = upcoming[0]
  const profile = warning && s.profiles.find((p) => p.id === warning.profile)
  const expired = warning && warning.deadline! <= s.now
  const updated = profile && profile.version !== warning.profileVersion
  const canResume = expired && profile && !blocked(profile, s.now, s.strict)
  const rows = warning ? affectedBy(s, warning as Required<typeof warning>) : []
  const cpu = live
    .reduce((n, r) => n + r.cpu, 0)
    .toFixed(1)
    .replace('.', ',')
  const memory = live.reduce((n, r) => n + r.memory, 0)
  function go(p: Page) {
    pageSet(p)
    showDrawer(false)
    setQuery('')
    if (p === 'Visão geral' && page === p) setFilters({})
  }
  function openRun(id: string, t = 'Resumo') {
    if (page !== 'Visão geral') {
      go('Visão geral')
      setFilters({})
    }
    tabs(t)
    select(id)
  }
  function choose(scenario: Scenario, reset = false) {
    resetConfigs()
    setRoot('main')
    bridge.reset(scenario)
    setFilters({})
    setQuery('')
    reload((x) => x + 1)
    launch(undefined)
    settings(false)
    details(undefined)
    link(undefined)
    update(undefined)
    go(
      scenario === 'Configuração por IA'
        ? 'Agentes de IA'
        : scenario === 'Docker indisponível'
          ? 'Containers'
          : scenario === 'Processo sem vínculo'
            ? 'Sem vínculo'
            : 'Visão geral',
    )
    select(
      scenario === 'Carga elevada'
        ? 'worker'
        : scenario === 'Falha ao parar' || scenario === 'PID reutilizado'
          ? 'local'
          : 'remote',
    )
    tabs(
      scenario === 'Dia normal'
        ? 'Logs'
        : scenario.startsWith('Credencial') || scenario === 'Acessos separados'
          ? 'Dependências'
          : 'Resumo',
    )
    if (['Porta ocupada', 'Divergência de porta', 'Diretório removido', 'Runtime ausente'].includes(scenario))
      launch({})
    if (reset) {
      try {
        localStorage.removeItem('orca.demo.columns')
      } catch {}
      setSmall(false)
      collapse(false)
      toast('Demonstração restaurada.')
    }
  }
  function perform(r: Run, mode: 'stop' | 'restart') {
    const result = mode === 'stop' ? bridge.stopExecution(r.id) : bridge.restartExecution(r.id)
    if (check(result) && result.id) {
      if (mode === 'restart') {
        setFilters({})
        setQuery('')
      }
      openRun(result.id, 'Logs')
    } else if (!result.ok && mode === 'restart') launch(seedFrom(r))
  }
  const c: Controls = {
    s,
    impact: setImpact,
    agent: (id) => {
      setRoot(id)
      go('Agentes de IA')
    },
    openRun,
    go,
    launch,
    link,
    renew: update,
    preview: (r) => {
      details({ r, mode: 'preview' })
      bridge.record('Prévia simulada de ' + endpoint(r), r.id)
    },
    action: (r, mode) => {
      if (mode === 'stop' || mode === 'restart') {
        if (
          alive(r) &&
          (s.runs.some((z) => alive(z) && z.deps.includes(r.id)) ||
            (mode === 'stop' && (r.container || r.tunnel)))
        )
          details({ mode, r })
        else perform(r, mode)
      } else {
        details({ r, mode })
        if (mode !== 'takeover')
          bridge.record(
            mode === 'source'
              ? 'Terminal de origem aberto em modo de leitura.'
              : 'Consulta à pasta de origem.',
            r.id,
          )
      }
    },
  }
  useEffect(() => {
    if (!inOrca) document.documentElement.classList.toggle('light', theme === 'light')
  }, [theme])
  useEffect(() => {
    const resize = () => isMobile(window.innerWidth <= 760)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (document.querySelector('[role=dialog]') || e.defaultPrevented) return
      if (e.key === 'Escape') {
        if (drawer) showDrawer(false)
        else select(undefined)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        launch({})
        return
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'k')) {
        e.preventDefault()
        document.querySelector<HTMLInputElement>('[data-primary]')?.focus()
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [drawer])
  useEffect(
    () =>
      bridge.subscribeEvents((ev) => {
        if (ev.level === 'error') toast(ev.message, 'error')
        else if (ev.level === 'warning' && ev.message.includes('expirada.')) toast(ev.message, 'info')
      }),
    [],
  )
  const refresh = () => {
    bridge.scan()
    scan(true)
    setTimeout(() => scan(false), 570)
    toast('Inventário atualizado.')
  }
  const toggleTheme = () => setTheme(theme === 'light' ? 'dark' : 'light')
  const nav = (p: Page) => {
    const Icon = pages[p],
      sel = page === p
    return (
      <button
        key={p}
        className={'nav-item' + (sel ? ' current' : '')}
        aria-label={p}
        aria-current={sel ? 'page' : undefined}
        title={p}
        onClick={() => go(p)}
      >
        <Icon />
        <span>{p}</span>
        {p === 'Sem vínculo' && !!unassigned.length && <b>{unassigned.length}</b>}
        {p === 'Credenciais' && warning && <i className="dot" />}
        {p === 'Containers' && !s.docker && <AlertTriangle style={{ color: 'var(--amber)' }} />}
      </button>
    )
  }
  const startButton = (
    <button className="btn primary execute" title="Nova execução (⌘ Enter)" onClick={() => launch({})}>
      <Play />
      Executar
    </button>
  )
  return (
    <Tooltip.Provider delayDuration={400}>
      <div
        className={
          'shell' +
          (inOrca ? ' hosted' : '') +
          (small ? ' compact' : '') +
          (collapsed && !narrow ? ' collapsed' : '') +
          (drawer ? ' drawer' : '')
        }
      >
        <header className="titlebar">
          <div className="row left-bar">
            {!inOrca && (
              <div className="lights" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
            )}
            <IconButton
              label={narrow ? 'Abrir navegação' : collapsed ? 'Expandir navegação' : 'Recolher navegação'}
              onClick={() => (narrow ? showDrawer(!drawer) : collapse(!collapsed))}
            >
              {narrow ? <Menu /> : <PanelLeft />}
            </IconButton>
          </div>
          {!inOrca && (
            <div className="brand">
              <Logo />
              Orca
            </div>
          )}
          <div className="row right-bar">
            <Demo c={c} choose={choose} />
            {!inOrca && <div className="bar-div" />}
            {!inOrca && (
              <IconButton
                label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}
                onClick={toggleTheme}
              >
                {theme === 'dark' ? <Sun /> : <Moon />}
              </IconButton>
            )}
            {!inOrca && (
              <IconButton
                label={small ? 'Visão expandida' : 'Visão compacta'}
                onClick={() => {
                  setSmall(!small)
                  showDrawer(false)
                }}
              >
                {small ? <PanelRightClose /> : <PanelRightOpen />}
              </IconButton>
            )}
          </div>
        </header>
        <div className="work-area">
          {drawer && narrow && (
            <button className="drawer-bg" aria-label="Fechar navegação" onClick={() => showDrawer(false)} />
          )}
          <aside>
            <div className="side-title">
              <button onClick={() => go('Visão geral')} aria-label="Runtime">
                <span>
                  <Activity />
                </span>
                <strong>Runtime</strong>
              </button>
              {narrow && (
                <IconButton label="Fechar menu" onClick={() => showDrawer(false)}>
                  <X />
                </IconButton>
              )}
            </div>
            <div className="nav-scroll">
              <nav>
                {nav('Visão geral')}
                {nav('Projetos')}
                {nav('Sem vínculo')}
                <div className="side-label">
                  <span>Recursos</span>
                </div>
                {nav('Portas')}
                {nav('Containers')}
                {nav('Túneis')}
                {nav('Credenciais')}
                <hr />
                {nav('Agentes de IA')}
                {nav('Eventos')}
              </nav>
            </div>
            {profile && (
              <div className={'alert-box' + (expired ? ' expired' : '')}>
                <div className="row">
                  <Clock3 />
                  <b>
                    {expired
                      ? canResume
                        ? 'Retomada pendente'
                        : 'Prazo vencido'
                      : (warning.localDeadline === warning.deadline ? 'Limite em ' : 'Expira em ') +
                        remaining(warning.deadline, s.now)}
                  </b>
                </div>
                <button
                  className="impact-link"
                  title="Ver impacto do vencimento"
                  onClick={() => {
                    showDrawer(false)
                    setImpact(warning)
                  }}
                >
                  {profile.name} · {rows.length} {rows.length === 1 ? 'serviço' : 'serviços'}
                </button>
                <button
                  onClick={() => {
                    showDrawer(false)
                    updated || canResume ? setImpact(warning) : update(profile.id)
                  }}
                >
                  {updated || canResume ? 'Ver dependências' : 'Atualizar credencial'}
                  <ChevronRight />
                </button>
              </div>
            )}
            <div className="side-foot">
              <button
                className="nav-item"
                title="Preferências"
                aria-label="Preferências"
                onClick={() => {
                  showDrawer(false)
                  settings(true)
                }}
              >
                <Settings2 />
                <span>Preferências</span>
              </button>
            </div>
          </aside>
          <main key={epoch + '-' + page}>
            <div className="page-heading row between">
              <div className="row title-group">
                <h1>{page}</h1>
                {page === 'Visão geral' && (
                  <button
                    className="live-count"
                    title="Filtrar serviços gerenciados ativos"
                    onClick={() => {
                      setQuery('')
                      setFilters(
                        filters.Estado === 'Pronto' ? {} : { Estado: 'Pronto', Controle: 'Gerenciado' },
                      )
                    }}
                  >
                    <i className="dot" />
                    {active.filter((r) => r.state === 'Pronto').length}{' '}
                    {active.some((r) => r.state !== 'Pronto') ? 'prontas' : 'em execução'}
                  </button>
                )}
              </div>
              <div className="row page-acts">
                {page === 'Agentes de IA' && <Badge tone="purple">Simulação</Badge>}
                <IconButton label="Atualizar inventário" onClick={refresh}>
                  <RefreshCw className={scanning ? 'rotate' : ''} />
                </IconButton>
                {page !== 'Agentes de IA' && startButton}
              </div>
            </div>
            {page === 'Agentes de IA' ? (
              <div className="resource-scroll">
                <Agents c={c} root={root} setRoot={setRoot} />
              </div>
            ) : page === 'Visão geral' ? (
              <Overview
                {...{ c, query, setQuery, filters, setFilters, sel, tab, setTab: tabs, compact: small }}
                close={() => select(undefined)}
              />
            ) : (
              <>
                <div className="control-strip row">
                  <SearchField
                    value={query}
                    change={setQuery}
                    placeholder={'Buscar em ' + page.toLowerCase()}
                    shortcut
                  />
                </div>
                <div className="resource-scroll">
                  {page === 'Projetos' ? (
                    <Projects
                      c={c}
                      query={query}
                      showTree={(id) => {
                        go('Visão geral')
                        setFilters({ Worktree: id })
                        select(undefined)
                      }}
                    />
                  ) : page === 'Sem vínculo' ? (
                    <Inbox c={c} query={query} />
                  ) : page === 'Eventos' ? (
                    <EventList
                      c={c}
                      events={s.events.filter((e) =>
                        matches(query, e.message, clock(e.time), e.level, e.runId),
                      )}
                    />
                  ) : (
                    <Resources
                      page={page}
                      query={query}
                      openRun={(id) => openRun(id)}
                      onRenew={update}
                      go={go}
                    />
                  )}
                </div>
              </>
            )}
          </main>
        </div>
        <footer className="statusbar">
          <div className="row">
            <span className="host">
              <i className="dot" />
              Mac simulado
            </span>
            <i className="bar-div" />
            <button onClick={() => go('Containers')}>
              <Box />
              OrbStack{!s.docker ? ' indisponível' : ''}
            </button>
            <i className="bar-div secondary" />
            <span
              className="secondary"
              title="Soma das aplicações. Cada núcleo pode contribuir com até 100% de CPU."
            >
              CPU {cpu}%
            </span>
            <span className="secondary">
              Memória {memory >= 1024 ? (memory / 1024).toFixed(2).replace('.', ',') + ' GB' : memory + ' MB'}
            </span>
          </div>
          <div className="row">
            <button className="secondary" onClick={() => go('Eventos')}>
              <History />
              Eventos
            </button>
            <i className="bar-div secondary" />
            <button
              title={s.paused ? 'Retomar coleta' : 'Pausar coleta'}
              onClick={() => bridge.pauseScan(!s.paused)}
            >
              {s.paused ? <Play /> : <Pause />}
              <span>{s.paused ? 'Coleta pausada' : 'Última coleta'}</span> {clock(s.lastScan)}
            </button>
          </div>
        </footer>
      </div>
      {impact && (
        <Impact
          r={s.runs.find((r) => r.id === impact.id) ?? impact}
          c={{
            ...c,
            openRun: (id, tab) => {
              setFilters({})
              setQuery('')
              openRun(id, tab)
            },
          }}
          close={() => setImpact(undefined)}
        />
      )}
      {seed && (
        <Launch
          seed={seed}
          onClose={() => launch(undefined)}
          onRenew={update}
          onStarted={(id) => {
            launch(undefined)
            setFilters({})
            setQuery('')
            openRun(id, 'Logs')
          }}
        />
      )}
      {renew && <Renew id={renew} onClose={() => update(undefined)} />}
      {linkTo && <LinkModal r={linkTo} c={c} close={() => link(undefined)} />}
      {detail && (
        <ActionModal
          c={c}
          detail={{ ...detail, r: s.runs.find((r) => r.id === detail.r.id) || detail.r }}
          perform={perform}
          close={() => details(undefined)}
        />
      )}
      {prefs && (
        <Modal
          title="Preferências do Runtime"
          width={470}
          onClose={() => settings(false)}
          footer={
            <button className="btn primary" onClick={() => settings(false)}>
              Concluir
            </button>
          }
        >
          <div className="stack">
            {inOrca ? (
              <p className="muted">Cores e largura acompanham o painel do Orca.</p>
            ) : (
              <label>
                Tema
                <select value={theme} onChange={(e) => setTheme(e.target.value)}>
                  <option value="dark">Escuro</option>
                  <option value="light">Claro</option>
                </select>
              </label>
            )}
            <label className="row">
              <input
                type="checkbox"
                checked={s.strict}
                onChange={(e) => bridge.setStrict(e.target.checked)}
              />
              Modo estrito de credenciais
            </label>
            <p className="muted">
              Exige expiração confiável ou prazo local para sessões temporárias. A parada ocorre ao vencer o
              primeiro limite, sem margem adicional.
            </p>
            <label className="row">
              <input type="checkbox" checked={!s.paused} onChange={() => bridge.pauseScan(!s.paused)} />
              Atualizar inventário a cada 5 segundos
            </label>
            <hr />
            <b>Atalhos</b>
            <p className="muted">/ para buscar · ⌘ Enter para executar · Esc para fechar</p>
            <p className="notice">
              Demonstração com dados fictícios. O relógio continua ativo com a coleta pausada e funciona
              enquanto esta prévia estiver aberta.
            </p>
          </div>
        </Modal>
      )}
      <ToastView />
    </Tooltip.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

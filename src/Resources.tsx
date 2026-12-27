import { Modal, Badge, IconButton, toast, copyText } from './ui'
import { bridge, useRuntime, profileState, blocked } from './bridge'
import {
  alive,
  remaining,
  type Run,
  type Profile,
  type Port,
  type ProfileState,
  type Container,
  type Page,
} from './model'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { matches, check, endpoint as runEndpoint } from './shared'
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  Box,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  Database,
  GitBranch,
  KeyRound,
  LockKeyhole,
  Monitor,
  Network,
  Play,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  Square,
  Unplug,
} from 'lucide-react'
import './resources.css'

const EXAMPLE = '<EXEMPLO>'
const EXAMPLE_KEYS = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']
const legacyBlock = (session: boolean) =>
  EXAMPLE_KEYS.slice(0, session ? 3 : 2)
    .map((key) => key + '=' + EXAMPLE)
    .join('\n')
const sessionExample = EXAMPLE_KEYS.map((key) => 'export ' + key + '="' + EXAMPLE + '"').join('\n')
const exampleBlock = (session: boolean) => (session ? sessionExample : legacyBlock(false))

// A demonstração reconhece somente o próprio modelo literal. Nenhum valor colado
// é armazenado no componente, enviado ao bridge, executado ou incluído nos logs.
function validExample(text: string, session: boolean) {
  const block = text.replace(/\r\n/g, '\n').replace(/\n$/, '')
  return block === EXAMPLE || block === exampleBlock(session) || block === legacyBlock(session)
}

const scopeLabel = (p: Profile) =>
  p.id === 'full'
    ? 'AWS · acesso completo'
    : p.id === 'db'
      ? 'Banco · acesso restrito'
      : (p.scope ?? 'AWS e banco')

function usesProfile(r: Run, p: Profile, currentOnly = false) {
  return (
    (r.profile === p.id && (!currentOnly || r.profileVersion === p.version)) ||
    (r.databaseProfile === p.id && (!currentOnly || r.databaseVersion === p.version))
  )
}

function impactedByProfile(runs: Run[], p: Profile, currentOnly = false) {
  const active = runs.filter((run) => run.managed && inUse(run))
  const affected = new Set(active.filter((run) => usesProfile(run, p, currentOnly)))
  for (const dependency of affected) {
    for (const run of active) if (run.deps.includes(dependency.id)) affected.add(run)
  }
  return [...affected]
}

function ExportPreview({ session }: { session: boolean }) {
  return (
    <details className="rs-exports">
      <summary>Formato das variáveis de ambiente</summary>
      <pre>{exampleBlock(session)}</pre>
      <p>Somente os marcadores fictícios são aceitos. Qualquer outro conteúdo é descartado.</p>
    </details>
  )
}

const minute = 60_000
const brt = 180 * minute
function localField(at: number) {
  return new Date(at - brt).toISOString().slice(0, 16)
}
function displayTime(at?: number) {
  if (at == null) return '—'
  const iso = localField(at)
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + ' às ' + iso.slice(11)
}

type Tone = 'good' | 'warn' | 'bad' | 'dim' | 'accent'

function Signal({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={'rs-signal rs-' + tone}>
      <i />
      {children}
    </span>
  )
}

function Options({
  items,
  current,
  change,
  children,
}: {
  items: [string, number][]
  current: number
  change: (value: number) => void
  children?: ReactNode
}) {
  return (
    <div className="rs-tools">
      <div role="group" aria-label="Filtrar lista" className="rs-options">
        {items.map(([label, count], index) => (
          <button type="button" key={label} onClick={() => change(index)} aria-pressed={current === index}>
            {label}
            <span>{count}</span>
          </button>
        ))}
      </div>
      {children}
    </div>
  )
}

function Disclosure({
  title,
  open,
  toggle,
  icon,
  sub,
}: {
  title: string
  open: boolean
  toggle: () => void
  icon: ReactNode
  sub?: ReactNode
}) {
  return (
    <button type="button" className="rs-disclosure" onClick={toggle} aria-expanded={open} title={title}>
      <ChevronRight className="rs-chevron" size={14} />
      <span className="rs-glyph">{icon}</span>
      <span className="rs-title">
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </button>
  )
}

function NoResults({ reset }: { reset?: () => void }) {
  return (
    <div className="rs-empty" role="status">
      <span>Nenhum item corresponde aos filtros.</span>
      {reset && (
        <button className="rs-link" onClick={reset}>
          Limpar filtros
        </button>
      )}
    </div>
  )
}

const typeNames: Record<Profile['type'], string> = {
  STS: 'Temporária manual · STS',
  SSO: 'SSO · Provider renovável',
  'Longa duração': 'Longa duração',
  Desconhecida: 'Tipo desconhecido',
}
const tones: Record<ProfileState, Tone> = {
  Válida: 'good',
  'Expira em breve': 'warn',
  Expirada: 'bad',
  'Expiração desconhecida': 'dim',
  'Validação indisponível': 'warn',
  'Renovação necessária': 'warn',
  'Prazo local vencido': 'bad',
}

const sourceNames: Record<Port['kind'], string> = {
  run: 'Aplicação',
  container: 'Container',
  tunnel: 'Túnel',
  tool: 'Ferramenta',
}
const inUse = (run: Run) => alive(run) || run.state === 'Preparando'
const refCount = (runs: Run[]) => (runs.length === 1 ? '1 execução' : runs.length + ' execuções')

function ProfileSignal({ p, now }: { p: Profile; now: number }) {
  const state = profileState(p, now)
  return <Signal tone={tones[state]}>{state}</Signal>
}

function Lifetime({ p, now }: { p: Profile; now: number }) {
  return (
    <span className="rs-lifetime">
      {p.expires == null ? (
        p.type === 'Longa duração' ? (
          'Sem expiração declarada'
        ) : (
          'Prazo desconhecido'
        )
      ) : (
        <span
          title={displayTime(p.expires) + ' (UTC−03:00)'}
          className={p.expires <= now ? 'rs-bad' : p.expires - now <= 10 * minute ? 'rs-warn' : ''}
        >
          {p.expires <= now ? displayTime(p.expires) : remaining(p.expires, now)}
        </span>
      )}
      {p.localUntil != null && (
        <small>Local · {p.localUntil <= now ? 'vencido' : remaining(p.localUntil, now)}</small>
      )}
    </span>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function RefLinks({ runs, view, profile }: { runs: Run[]; view: (id: string) => void; profile?: string }) {
  const { worktrees } = useRuntime()
  return (
    <div className="rs-references">
      {runs.map((run) => {
        const tree = worktrees.find((w) => w.id === run.worktree)
        const name = [
          tree?.project && !run.name.startsWith(tree.project) && tree.project,
          run.name,
          run.port && ':' + run.port,
          (!profile || profile === run.profile) && run.profileVersion && 'AWS v' + run.profileVersion,
          (!profile || profile === run.databaseProfile) &&
            run.databaseVersion &&
            'Banco v' + run.databaseVersion,
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <button
            key={run.id}
            className="rs-ref"
            onClick={() => view(run.id)}
            title={[tree?.branch, run.id, run.state].filter(Boolean).join(' · ')}
          >
            <span>{name}</span>
            <ChevronRight size={13} />
          </button>
        )
      })}
      {!runs.length && <span className="rs-dim">Sem execuções vinculadas</span>}
    </div>
  )
}

type ResourcesProps = {
  page: Page
  query: string
  openRun: (id: string) => void
  onRenew: (id: string) => void
  go: (page: Page) => void
}

export function Resources(props: ResourcesProps) {
  return (
    <section className="resources" aria-label={props.page}>
      {props.page === 'Credenciais' && <Credentials {...props} />}
      {props.page === 'Túneis' && <Tunnels {...props} />}
      {props.page === 'Containers' && <Containers {...props} />}
      {props.page === 'Portas' && <Ports {...props} />}
    </section>
  )
}

function Ports({ query, openRun, go }: ResourcesProps) {
  const { runs, worktrees, docker, tunnels, containers } = useRuntime()
  const [filter, setFilter] = useState(0)
  const [ascending, setAscending] = useState(true)
  const [open, setOpen] = useState('')
  const ports = bridge.listPorts()
  const filters = ['Todas', 'Aplicações', 'Containers', 'Túneis', 'Ferramentas']
  const kinds: Port['kind'][] = ['run', 'container', 'tunnel', 'tool']
  const rows = ports
    .map((p) => {
      const run = runs.find((r) => r.id === p.ownerId)
      const worktree = worktrees.find((t) => t.id === run?.worktree)
      const container = containers.find((c) => c.id === p.ownerId)
      const tunnel = tunnels.find((t) => t.id === p.ownerId)
      const key = [p.kind, p.ownerId, p.protocol, p.bind, p.port].join('-')
      return { p, key, run, worktree, container, tunnel }
    })
    .filter(({ p, run, worktree, container, tunnel }) =>
      matches(
        query,
        ':' + p.port,
        p.protocol,
        p.owner,
        sourceNames[p.kind],
        p.bind,
        p.pid,
        p.internal,
        run?.path,
        run?.name,
        worktree?.project,
        worktree?.branch,
        container?.compose,
        container?.image,
        tunnel?.target,
      ),
    )
  const shown = rows
    .filter(({ p }) => !filter || p.kind === kinds[filter - 1])
    .sort(({ p: a }, { p: b }) => (a.port - b.port) * (ascending ? 1 : -1))
  const requestedPort = /^:?\d{1,5}$/.test(query.trim()) ? Number(query.trim().replace(':', '')) : 0
  const lookup = requestedPort > 0 && requestedPort < 65536
  const owners = ports.filter((p) => p.port === requestedPort).map((p) => p.owner)
  return (
    <div className="rs-os">
      <Options
        current={filter}
        change={setFilter}
        items={filters.map((label, i) => [
          label,
          i === 0 ? rows.length : rows.filter(({ p }) => p.kind === kinds[i - 1]).length,
        ])}
      >
        <span className="rs-inline rs-meta">
          <Monitor size={14} /> Host local
        </span>
      </Options>
      {!docker && (
        <div role="status" className="rs-info rs-warning">
          <CircleAlert />
          Docker indisponível. As portas de containers precisam de nova verificação.
          <button className="rs-link" onClick={() => go('Containers')}>
            Ver containers
          </button>
        </div>
      )}
      {lookup && (
        <div role="status" className={'rs-info ' + (owners.length ? 'rs-warning' : 'rs-note')}>
          <Network />
          {owners.length
            ? 'Porta ' + requestedPort + ' em uso por ' + owners.join(', ') + '.'
            : 'Porta ' +
              requestedPort +
              ' sem dono no inventário. O início da execução verifica a disponibilidade novamente.'}
        </div>
      )}
      <div className="rs-grid rs-head">
        <button
          className="rs-inline"
          onClick={() => setAscending(!ascending)}
          aria-label="Inverter ordem das portas"
        >
          Porta {ascending ? <ArrowDownNarrowWide /> : <ArrowUpNarrowWide />}
        </button>
        <span>Endereço</span>
        <span>Proprietário</span>
        <span>Contexto</span>
        <span>Origem</span>
        <span />
      </div>
      {shown.map(({ p, key, run, worktree, container, tunnel }) => {
        const local = ['0.0.0.0', '::', '*'].includes(p.bind) ? 'localhost' : p.bind
        const ip = local.includes(':') && !local.startsWith('[') ? '[' + local + ']' : local
        const endpoint =
          run && p.protocol === 'TCP' && p.kind === 'run' ? runEndpoint(run) : ip + ':' + p.port
        const action = run
          ? () => openRun(run.id)
          : container
            ? () => go('Containers')
            : tunnel
              ? () => go('Túneis')
              : undefined
        const context =
          worktree?.project ||
          container?.compose ||
          tunnel?.type ||
          (p.kind === 'tool' ? 'Infraestrutura' : run ? 'Sem vínculo' : 'Host local')
        const label = run ? 'Ver execução' : container ? 'Ver containers' : 'Ver túneis'
        return (
          <div key={key}>
            <div className="rs-grid rs-row" data-open={open === key}>
              <button
                className="rs-inline rs-port-number"
                onClick={() => setOpen(open === key ? '' : key)}
                aria-expanded={open === key}
              >
                <ChevronRight size={14} className="rs-chevron" />
                <strong className="mono">:{p.port}</strong>
              </button>
              <span className="rs-extra">
                <span className="mono">{p.bind}</span>
                <small>{p.protocol}</small>
              </span>
              <div>
                {action ? (
                  <button className="rs-link" onClick={action}>
                    {p.owner}
                  </button>
                ) : (
                  <strong>{p.owner}</strong>
                )}
                <small>
                  {p.pid
                    ? 'PID ' + p.pid
                    : p.internal
                      ? 'Interna ' + p.internal
                      : tunnel
                        ? tunnel.target
                        : p.protocol}
                </small>
                <span className="rs-mobile rs-dim">
                  {context} · {sourceNames[p.kind]}
                </span>
              </div>
              <div className="rs-extra">
                {context}
                <small>{worktree?.branch || container?.context || (run?.managed ? 'Gerenciada' : '')}</small>
              </div>
              <span className="rs-extra rs-inline rs-dim">
                {container ? <Box /> : tunnel ? <Network /> : <Server />}
                {sourceNames[p.kind]}
              </span>
              <div className="rs-controls">
                <IconButton
                  label="Copiar endpoint"
                  onClick={() => copyText(endpoint, 'Endpoint copiado.', run?.id)}
                >
                  <Copy />
                </IconButton>
                {action && (
                  <IconButton label={label} onClick={action}>
                    <ChevronRight />
                  </IconButton>
                )}
              </div>
            </div>
            {open === key && (
              <div className="rs-inset">
                <dl>
                  <Field label="Endereço de escuta">
                    <span className="mono">
                      {p.bind}:{p.port}
                    </span>{' '}
                    · {p.protocol}
                  </Field>
                  <Field label="Escopo">
                    {local !== p.bind
                      ? 'Todas as interfaces'
                      : ['127.0.0.1', '::1', 'localhost'].includes(local)
                        ? 'Somente local'
                        : 'Interface específica'}
                  </Field>
                  <Field label="Proprietário">
                    {p.owner} · {sourceNames[p.kind]}
                    {p.pid ? ' · PID ' + p.pid : ''}
                  </Field>
                  {container && (
                    <Field label="Container">
                      {container.context} · {container.compose} · {p.internal}
                    </Field>
                  )}
                  {tunnel && <Field label="Destino">{tunnel.target}</Field>}
                  {run && (
                    <Field label="Diretório">
                      <span className="mono">{run.path}</span>
                    </Field>
                  )}
                </dl>
              </div>
            )}
          </div>
        )
      })}
      {!shown.length && !(lookup && !owners.length) && (
        <NoResults reset={filter ? () => setFilter(0) : undefined} />
      )}
    </div>
  )
}

function ContainerPorts({ container }: { container: Container }) {
  return (
    <div>
      {container.ports.map(({ host, internal }, index) =>
        host ? (
          <span
            key={index}
            className={'rs-inline mono ' + (container.running ? '' : 'rs-dim')}
            title={container.running ? 'Porta publicada' : 'Mapeamento configurado e inativo'}
          >
            {host} → {internal}
          </span>
        ) : (
          <span key={index} className="rs-internal">
            <LockKeyhole size={12} />
            <span className="mono">{internal}</span> interna
          </span>
        ),
      )}
      {!container.ports.length && <span className="rs-dim">Sem portas</span>}
    </div>
  )
}

function Containers(props: ResourcesProps) {
  const { query, openRun } = props
  const { containers, runs, worktrees, docker } = useRuntime()
  const [filter, setFilter] = useState(0)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [open, setOpen] = useState('')
  const [databases, setDatabases] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const retryTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(retryTimer.current), [docker])
  const rows = containers.filter((c) =>
    matches(
      query,
      c.id,
      c.context,
      c.compose,
      c.name,
      c.image,
      c.health,
      c.ports.map((p) => [p.host, p.internal]),
      c.worktree,
      worktrees.find((t) => t.id === c.worktree)?.branch,
    ),
  )
  const shown = rows.filter((c) => !filter || c.running === (filter === 1))
  const groups = new Map<string, Container[]>()
  shown.forEach((c) => {
    const id = [c.context, c.compose, c.worktree].join('#')
    groups.set(id, [...(groups.get(id) ?? []), c])
  })
  const active = rows.filter((c) => c.running).length
  function retry() {
    if (retrying) return
    setRetrying(true)
    retryTimer.current = window.setTimeout(() => {
      bridge.retryDocker()
      setRetrying(false)
      toast('Conexão com OrbStack restabelecida.', 'success')
    }, 420)
  }
  if (databases)
    return (
      <Databases
        {...props}
        back={(id = '') => {
          setOpen(id)
          setDatabases(false)
          if (id) {
            setFilter(0)
            setCollapsed([])
          }
        }}
      />
    )
  if (!docker)
    return (
      <div className="rs-docker rs-failure">
        <Box size={26} />
        <strong>Docker indisponível</strong>
        <p>
          O contexto OrbStack não respondeu. Verifique o engine e tente conectar de novo ao mesmo contexto.
        </p>
        <button className="btn" onClick={retry} aria-busy={retrying}>
          <RefreshCw />
          {retrying ? 'Conectando…' : 'Tentar novamente'}
        </button>
        <button className="rs-link" onClick={() => setDatabases(true)}>
          Ver bancos e conexões
        </button>
      </div>
    )
  return (
    <div className="rs-docker">
      <Options
        current={filter}
        change={setFilter}
        items={[
          ['Todos', rows.length],
          ['Ativos', active],
          ['Parados', rows.length - active],
        ]}
      >
        <div className="rs-inline">
          <span className="rs-inline rs-meta">
            <Signal tone="good">OrbStack conectado</Signal>
          </span>
          <button className="btn small" onClick={() => setDatabases(true)}>
            <Database />
            Bancos e conexões
          </button>
        </div>
      </Options>
      <div className="rs-grid rs-head">
        <span>Container / imagem</span>
        <span>Estado e saúde</span>
        <span>Host → container</span>
        <span>Em uso por</span>
        <span />
      </div>
      {Array.from(groups).map(([id, group]) => {
        const g = group[0]
        const tree = worktrees.find((w) => w.id === g.worktree)
        const hidden = collapsed.includes(id)
        return (
          <section key={id}>
            <button
              className="rs-group"
              aria-expanded={!hidden}
              onClick={() => setCollapsed(hidden ? collapsed.filter((c) => c !== id) : [...collapsed, id])}
            >
              <ChevronRight className="rs-chevron" size={14} />
              <span className="rs-dim">{g.context}</span>
              <span className="rs-dim">/</span>
              {g.compose}
              <span className="rs-inline rs-dim">
                <GitBranch size={13} />
                {tree?.branch || g.worktree || 'Sem worktree'}
              </span>
              <span className="rs-counter">{group.length}</span>
            </button>
            {!hidden &&
              group.map((c) => {
                const refs = runs.filter((r) => r.container === c.id && inUse(r))
                const expanded = c.id === open
                const toggle = () => setOpen(expanded ? '' : c.id)
                const canStop = !c.running || !refs.length
                const handle = () => {
                  if (!canStop) {
                    setOpen(c.id)
                    return
                  }
                  check(
                    bridge.toggleContainer(c.id),
                    c.name + (c.running ? ' parado. Volume preservado.' : ' iniciado.'),
                  )
                }
                const db = /postgres|mysql|mongo|redis|maria|valkey/i.test(c.image)
                return (
                  <div key={c.id}>
                    <div className="rs-grid rs-row" data-open={expanded}>
                      <Disclosure
                        open={expanded}
                        toggle={toggle}
                        icon={db ? <Database /> : <Box />}
                        title={c.name}
                        sub={c.image}
                      />
                      <div className="rs-state">
                        <Signal tone={c.running ? 'good' : 'dim'}>{c.running ? 'Ativo' : 'Parado'}</Signal>
                        <small>{c.running ? c.health : 'Sem verificação'}</small>
                      </div>
                      <div className="rs-extra">
                        <ContainerPorts container={c} />
                      </div>
                      <div className="rs-extra">
                        <button className="rs-link" onClick={toggle}>
                          {refCount(refs)}
                        </button>
                        {c.shared && <small>Compartilhado</small>}
                      </div>
                      <div className="rs-controls">
                        {c.running && c.ports.some((p) => p.host) && (
                          <IconButton
                            label="Copiar endpoint"
                            onClick={() =>
                              copyText('127.0.0.1:' + c.ports.find((p) => p.host)?.host, 'Endpoint copiado.')
                            }
                          >
                            <Copy />
                          </IconButton>
                        )}
                        <IconButton
                          label={
                            !canStop
                              ? 'Em uso · Ver dependentes'
                              : c.running
                                ? 'Parar container'
                                : 'Iniciar container'
                          }
                          onClick={handle}
                        >
                          {!canStop ? <LockKeyhole /> : c.running ? <Square /> : <Play />}
                        </IconButton>
                      </div>
                    </div>
                    {expanded && (
                      <div className="rs-inset">
                        <dl>
                          <Field label="Contexto / ID">
                            {c.context} · {c.id}
                          </Field>
                          <Field label="Worktree">
                            {tree ? <span className="mono">{tree.path}</span> : g.worktree || 'Sem worktree'}
                          </Field>
                          <Field label={c.running ? 'Portas' : 'Mapeamentos inativos'}>
                            <ContainerPorts container={c} />
                          </Field>
                          <Field label="Escopo">
                            {c.shared ? 'Compartilhado' : 'Dedicado'} · {refCount(refs)}
                          </Field>
                        </dl>
                        <RefLinks runs={refs} view={openRun} />
                        <div className="rs-dim">
                          {!canStop && 'Para parar este container, encerre as execuções que o utilizam. '}A
                          parada preserva os volumes e o engine do OrbStack.
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
          </section>
        )
      })}
      {!shown.length && <NoResults reset={filter ? () => setFilter(0) : undefined} />}
    </div>
  )
}

function Tunnels({ query, openRun, onRenew, go }: ResourcesProps) {
  const { tunnels, runs, profiles, now, strict } = useRuntime()
  const [filter, setFilter] = useState(0)
  const [open, setOpen] = useState('')
  const rows = tunnels.filter((t) =>
    matches(query, t.name, t.type, t.target, ':' + t.port, profiles.find((p) => p.id === t.profile)?.name),
  )
  const active = rows.filter((t) => t.connected).length
  const shown = rows.filter((t) => !filter || t.connected === (filter === 1))
  return (
    <div className="rs-tunnel">
      <Options
        current={filter}
        change={setFilter}
        items={[
          ['Todos', rows.length],
          ['Conectados', active],
          ['Desconectados', rows.length - active],
        ]}
      >
        <button className="rs-link rs-meta" onClick={() => go('Credenciais')}>
          <KeyRound />
          Ver credenciais
        </button>
      </Options>
      <div className="rs-grid rs-head">
        <span>Túnel / destino</span>
        <span>Transporte</span>
        <span>Credencial AWS</span>
        <span>Dependentes</span>
        <span />
      </div>
      {shown.map((t) => {
        const p = profiles.find((p) => p.id === t.profile)!
        const refs = runs.filter((r) => r.tunnel === t.id && inUse(r))
        const dependents = runs.filter(
          (r) => !refs.includes(r) && inUse(r) && r.deps.some((d) => refs.some((ref) => ref.id === d)),
        )
        const allRefs = [...refs, ...dependents]
        const expanded = open === t.id
        const toggle = () => setOpen(expanded ? '' : t.id)
        const block = !t.connected && blocked(p, now, strict)
        const locked = t.connected && refs.length > 0
        const older = t.profileVersion !== p.version && t.connected
        const handle = () => {
          if (t.connected && !t.reachable) {
            check(bridge.checkTarget(t.id), 'Destino verificado. Conectividade restabelecida.')
            return
          }
          if (locked) {
            setOpen(t.id)
            return
          }
          if (block) {
            onRenew(p.id)
            return
          }
          check(bridge.toggleTunnel(t.id), t.name + (t.connected ? ' desconectado.' : ' conectado.'))
        }
        const endpoint = '127.0.0.1:' + t.port
        return (
          <div key={t.id}>
            <div className="rs-grid rs-row" data-open={expanded}>
              <Disclosure
                open={expanded}
                toggle={toggle}
                icon={<Network />}
                title={t.name}
                sub={
                  <>
                    <span className="rs-inline">
                      {t.type} · <span className="mono">:{t.port}</span>
                    </span>
                    <span className="mono">{t.target}</span>
                  </>
                }
              />
              <div className="rs-state">
                <Signal tone={t.connected ? 'good' : 'dim'}>
                  {t.connected ? 'Conectado' : 'Desconectado'}
                </Signal>
                <small>
                  {!t.connected
                    ? 'Destino não verificado'
                    : t.reachable
                      ? 'Destino acessível'
                      : 'Destino indisponível'}
                </small>
              </div>
              <div className="rs-extra">
                <strong>{p.name}</strong>
                <small>
                  {older ? 'Versão em uso · v' + t.profileVersion : <ProfileSignal p={p} now={now} />}
                </small>
                {older ? (
                  <small>Prazo · {remaining(t.deadline, now)}</small>
                ) : (
                  <small>
                    <Lifetime p={p} now={now} />
                  </small>
                )}
              </div>
              <div className="rs-extra">
                <button className="rs-link" onClick={toggle}>
                  {refCount(allRefs)}
                </button>
                {!!dependents.length && <small>Inclui dependência indireta</small>}
              </div>
              <div className="rs-controls">
                <button className="btn small" onClick={handle}>
                  {t.connected && !t.reachable ? (
                    <RefreshCw />
                  ) : locked ? (
                    <LockKeyhole />
                  ) : block ? (
                    <KeyRound />
                  ) : t.connected ? (
                    <Unplug />
                  ) : (
                    <Plug />
                  )}
                  {t.connected && !t.reachable
                    ? 'Verificar destino'
                    : locked
                      ? 'Em uso'
                      : block
                        ? 'Atualizar'
                        : t.connected
                          ? 'Desconectar'
                          : 'Conectar'}
                </button>
              </div>
            </div>
            {expanded && (
              <div className="rs-inset">
                <dl>
                  <Field label="Porta local">
                    <span className="rs-inline mono">
                      {endpoint}
                      <IconButton
                        label="Copiar endpoint"
                        onClick={() => copyText(endpoint, 'Endpoint copiado.')}
                      >
                        <Copy />
                      </IconButton>
                    </span>
                    <span className="rs-dim">{t.connected ? 'Listener ativo' : 'Sem listener do túnel'}</span>
                  </Field>
                  <Field label="Destino">
                    <span className="mono">{t.target}</span>
                    <br />
                    <Badge tone="purple">REMOTO</Badge>
                  </Field>
                  <Field label="Perfil disponível">
                    {p.name} · v{p.version}
                    <ProfileSignal p={p} now={now} />
                    <Lifetime p={p} now={now} />
                  </Field>
                  <Field label="Sessão">
                    {t.connected
                      ? 'v' +
                        t.profileVersion +
                        ' · ' +
                        (t.deadline ? displayTime(t.deadline) + ' (BRT)' : 'Sem prazo')
                      : 'Nenhuma sessão ativa'}
                  </Field>
                </dl>
                <RefLinks runs={allRefs} view={openRun} />
                {block && (
                  <div className="rs-info rs-warning">
                    <CircleAlert />
                    {block}
                  </div>
                )}
                {locked && (
                  <p className="rs-dim">Encerre as execuções que usam este túnel antes de desconectá-lo.</p>
                )}
                {older && (
                  <p className="rs-dim">
                    Esta sessão mantém a versão anterior até o encerramento. A próxima conexão usará a nova
                    versão.
                  </p>
                )}
              </div>
            )}
          </div>
        )
      })}
      {!shown.length && <NoResults reset={filter ? () => setFilter(0) : undefined} />}
    </div>
  )
}

function Credentials({ query, openRun, onRenew }: ResourcesProps) {
  const { profiles, runs, now, strict, tunnels } = useRuntime()
  const [filter, setFilter] = useState(0)
  const [open, setOpen] = useState('')
  const [limit, setLimit] = useState('')
  const [expire, setExpire] = useState('')
  const rows = profiles.filter((p) =>
    matches(
      query,
      p.name,
      typeNames[p.type],
      scopeLabel(p),
      p.account,
      p.account.replaceAll(' ', ''),
      p.role,
      profileState(p, now),
    ),
  )
  const needsAttention = (p: Profile) => profileState(p, now) !== 'Válida'
  const used = (p: Profile) => runs.some((r) => usesProfile(r, p) && inUse(r))
  const shown = rows.filter((p) => !filter || (filter === 1 ? needsAttention(p) : used(p)))
  const expiration = profiles.find((p) => p.id === expire)
  const affected = expiration ? impactedByProfile(runs, expiration, true) : []
  return (
    <div className="rs-aws">
      <Options
        current={filter}
        change={setFilter}
        items={[
          ['Perfis', rows.length],
          ['Atenção', rows.filter(needsAttention).length],
          ['Em uso', rows.filter(used).length],
        ]}
      >
        <label
          className="rs-strict"
          title="Exige validade conhecida ou prazo local para iniciar uma sessão temporária."
        >
          <ShieldCheck />
          Modo estrito
          <input
            type="checkbox"
            role="switch"
            checked={strict}
            onChange={(e) => bridge.setStrict(e.target.checked)}
          />
        </label>
      </Options>
      <div className="rs-grid rs-head">
        <span>Perfil / acesso</span>
        <span>Estado</span>
        <span>Validade AWS</span>
        <span>Dependentes</span>
        <span />
      </div>
      {shown.map((p) => {
        const refs = runs.filter((r) => usesProfile(r, p) && inUse(r))
        const indirect = impactedByProfile(runs, p).filter((r) => !refs.includes(r))
        const waiting = runs.filter((r) => usesProfile(r, p) && r.state === 'Aguardando credencial')
        const sessions = tunnels.filter((t) => t.profile === p.id && t.connected)
        const expanded = p.id === open
        const toggle = () => setOpen(expanded ? '' : p.id)
        const reason = blocked(p, now, strict)
        const old = refs.some(
          (r) =>
            (r.profile === p.id && r.profileVersion !== p.version) ||
            (r.databaseProfile === p.id && r.databaseVersion !== p.version),
        )
        const hasExpiry = p.expires != null && p.expires > now
        return (
          <div key={p.id}>
            <div className="rs-grid rs-row" data-open={expanded}>
              <Disclosure
                open={expanded}
                toggle={toggle}
                icon={p.scope === 'Banco' ? <Database /> : <KeyRound />}
                title={p.name}
                sub={
                  <>
                    <span className={'rs-scope' + (p.scope === 'Banco' ? ' rs-db-scope' : '')}>
                      {scopeLabel(p)}
                    </span>
                    {typeNames[p.type]} · v{p.version}
                  </>
                }
              />
              <div className="rs-state">
                <ProfileSignal p={p} now={now} />
                <span className="rs-mobile">
                  <Lifetime p={p} now={now} />
                </span>
              </div>
              <div className="rs-extra">
                <Lifetime p={p} now={now} />
                {hasExpiry && !p.localUntil && <small>{displayTime(p.expires)} BRT</small>}
              </div>
              <div className="rs-extra">
                <button className="rs-link" onClick={toggle}>
                  {refCount([...refs, ...indirect])}
                </button>
                {!!indirect.length && <small>Inclui dependência indireta</small>}
                {!!waiting.length && <small>{waiting.length} em espera</small>}
                {old && <small>Versão anterior</small>}
              </div>
              <div className="rs-controls">
                <button
                  className="btn small"
                  onClick={() =>
                    p.unavailable ? check(bridge.validate(p.id), 'Perfil validado.') : onRenew(p.id)
                  }
                >
                  <RefreshCw />
                  {p.unavailable ? 'Validar' : 'Atualizar'}
                </button>
              </div>
            </div>
            {expanded && (
              <div className="rs-inset">
                <dl>
                  <Field label="Conta e função esperadas">
                    {p.account}
                    <br />
                    {p.role}
                  </Field>
                  <Field label="Identidade validada">
                    {p.validated && !p.unavailable ? (
                      <>
                        {p.account} · {p.role}
                        <br />
                        <span className="rs-dim">{displayTime(p.validated)} BRT</span>
                      </>
                    ) : (
                      'Sem confirmação'
                    )}
                  </Field>
                  <Field label="Validade da AWS">
                    {p.expires != null
                      ? displayTime(p.expires) + ' (UTC−03:00)'
                      : p.type === 'Longa duração'
                        ? 'Sem expiração declarada'
                        : 'Desconhecida'}
                  </Field>
                  <Field label="Prazo local de uso">
                    {p.localUntil && <div>{displayTime(p.localUntil)} BRT</div>}
                    <button className="rs-link" onClick={() => setLimit(p.id)}>
                      <Clock3 />
                      {p.localUntil ? 'Ajustar prazo local' : 'Definir prazo local'}
                    </button>
                  </Field>
                </dl>
                {reason && (
                  <div className="rs-info rs-warning">
                    <CircleAlert />
                    {p.unavailable
                      ? 'A rede impediu a validação. A credencial pode continuar válida.'
                      : reason}
                  </div>
                )}
                {old && (
                  <div className="rs-info rs-note">
                    <Clock3 />
                    As execuções em andamento mantêm a versão usada no início e o prazo original. Reinicie
                    para usar a nova versão.
                  </div>
                )}
                <RefLinks runs={[...refs, ...waiting]} view={openRun} profile={p.id} />
                {!!indirect.length && (
                  <div className="rs-inline rs-dim">
                    Uso indireto <RefLinks runs={indirect} view={openRun} profile={p.id} />
                  </div>
                )}
                {!!waiting.length && (
                  <p className="rs-dim">
                    {reason
                      ? 'Atualize o perfil para liberar novos inícios.'
                      : 'A retomada é manual. Abra a execução em espera para iniciá-la.'}
                  </p>
                )}
                {!!sessions.length && (
                  <div className="rs-dim">
                    Túneis em uso · {sessions.map((t) => t.name + ' v' + t.profileVersion).join(', ')}
                  </div>
                )}
                <ExportPreview session={p.type !== 'Longa duração'} />
                <div className="rs-inline">
                  <button
                    className="btn small"
                    onClick={() =>
                      copyText(
                        exampleBlock(p.type !== 'Longa duração'),
                        'Credencial de demonstração copiada.',
                      )
                    }
                  >
                    <Copy />
                    Copiar credencial de demonstração
                  </button>
                  {hasExpiry && (
                    <button className="btn small" onClick={() => setExpire(p.id)}>
                      <Clock3 />
                      Expirar agora
                    </button>
                  )}
                  {p.unavailable && (
                    <button className="btn small" onClick={() => onRenew(p.id)}>
                      Atualizar credencial
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {!shown.length && <NoResults reset={filter ? () => setFilter(0) : undefined} />}
      <div className="rs-policy rs-meta">
        <ShieldCheck size={15} />
        {strict
          ? 'O modo estrito exige validade ou prazo local para credenciais temporárias.'
          : 'Modo estrito desligado. Uma credencial sem prazo pode permanecer ativa.'}{' '}
        A renovação exige retomada manual.
      </div>
      {limit && <CredentialDialog id={limit} localOnly onClose={() => setLimit('')} />}
      {expiration && (
        <Modal
          title="Expirar credencial agora?"
          onClose={() => setExpire('')}
          width={475}
          footer={
            <>
              <button className="btn ghost" onClick={() => setExpire('')}>
                Cancelar
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  bridge.expire(expiration.id)
                  setExpire('')
                }}
              >
                Expirar agora
              </button>
            </>
          }
        >
          <div className="stack">
            <p>
              O perfil{' '}
              <strong>
                {expiration.name} · v{expiration.version}
              </strong>{' '}
              vencerá agora. Os túneis gerenciados desta versão serão encerrados.
            </p>
            {affected.length ? (
              <div>
                <strong>Execuções que serão interrompidas</strong>
                <p>{affected.map((r) => r.name + (r.port ? ' :' + r.port : '')).join(', ')}</p>
              </div>
            ) : (
              <p>Nenhuma execução ativa usa esta versão.</p>
            )}
            <p className="muted">Os bancos compartilhados serão preservados.</p>
          </div>
        </Modal>
      )}
    </div>
  )
}

type RenewProps = { id: string; onClose: () => void }
export function Renew({ id, onClose }: RenewProps) {
  return <CredentialDialog id={id} key={id} onClose={onClose} />
}

function CredentialDialog({ id, onClose, localOnly = false }: RenewProps & { localOnly?: boolean }) {
  const { profiles, now, runs } = useRuntime()
  const p = profiles.find((p) => p.id === id)
  const [mode, setMode] = useState(localOnly ? 'local' : 'renew')
  const [example, setExample] = useState(false)
  const [expires, setExpires] = useState(() => localField(now + 60 * minute))
  const [until, setUntil] = useState(() =>
    localField((p?.localUntil ?? 0) > now ? p!.localUntil! : now + 30 * minute),
  )
  const [error, setError] = useState('')
  const [includeLocal, setIncludeLocal] = useState((p?.localUntil ?? 0) > now)
  if (!p) return null
  const onlyLocal = mode === 'local'
  const hasSession = p.type !== 'Longa duração'
  const inputs = ['ID de acesso', 'Chave secreta', 'Token de sessão'].slice(0, hasSession ? 3 : 2)
  const refs = runs.filter((r) => usesProfile(r, p, true) && inUse(r))
  const live = refs.length > 0
  const parseTime = (time: string) => Date.parse(time + '-03:00')
  const awsEnd = onlyLocal ? p.expires : hasSession ? parseTime(expires) : undefined
  const useEnd = onlyLocal || includeLocal ? parseTime(until) : undefined
  const localIsLater = !!(awsEnd && useEnd && useEnd > awsEnd)
  const title = localOnly ? 'Prazo local de uso' : 'Atualizar credencial'

  function importExample(text: string) {
    const valid = validExample(text, hasSession)
    setExample(valid)
    setError(valid ? '' : 'Use apenas o bloco de exemplo da demonstração. O conteúdo colado foi descartado.')
  }
  function submit(removeLocal = false) {
    if (!onlyLocal && !example) {
      setError('Selecione “Colar exemplo” para preencher os campos fictícios.')
      return
    }
    if (!onlyLocal && hasSession && (!awsEnd || awsEnd <= now)) {
      setError('Informe uma expiração posterior ao horário da demonstração.')
      return
    }
    if (!removeLocal && (onlyLocal || includeLocal) && (!useEnd || useEnd <= now)) {
      setError('Escolha um prazo local posterior ao horário da demonstração.')
      return
    }
    const result = onlyLocal
      ? bridge.setLocalDeadline(id, removeLocal ? undefined : useEnd)
      : bridge.updateCredentialReference(id, { expires: awsEnd, localUntil: useEnd })
    if (!result.ok) {
      setError(result.error ?? 'Confira os prazos e tente novamente.')
      return
    }
    onClose()
    toast(
      onlyLocal
        ? removeLocal
          ? 'Prazo local removido.'
          : 'Prazo local atualizado.'
        : live
          ? 'Nova versão disponível. As execuções atuais mantêm a anterior.'
          : 'Credencial atualizada. A retomada é manual.',
    )
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      width={560}
      footer={
        <>
          {onlyLocal && p.localUntil && (
            <button className="btn ghost rs-push" onClick={() => submit(true)}>
              Remover prazo
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" type="submit" form="rs-profile-form">
            {onlyLocal ? 'Aplicar prazo local' : 'Atualizar credencial'}
          </button>
        </>
      }
    >
      <form
        id="rs-profile-form"
        className="rs-renew stack"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="rs-inline between">
          <div>
            <strong className="rs-inline">
              <KeyRound />
              {p.name}
              <Badge tone="purple">v{p.version}</Badge>
              <Badge tone={p.scope === 'Banco' ? 'blue' : 'muted'}>{scopeLabel(p)}</Badge>
            </strong>
            <p className="rs-meta">
              {p.account} · {p.role}
            </p>
          </div>
          <ProfileSignal p={p} now={now} />
        </div>
        {!localOnly && (
          <div className="rs-options rs-tabs" role="group" aria-label="Tipo de atualização">
            <button
              type="button"
              aria-pressed={!onlyLocal}
              onClick={() => {
                setMode('renew')
                setError('')
              }}
            >
              Nova versão
            </button>
            <button
              type="button"
              aria-pressed={onlyLocal}
              onClick={() => {
                setMode('local')
                setError('')
              }}
            >
              Somente prazo local
            </button>
          </div>
        )}
        {!onlyLocal && (
          <>
            <div className="rs-inline between">
              <span className="rs-meta">Cole o bloco fictício em um dos campos.</span>
              <button
                type="button"
                className="btn small"
                onClick={() => importExample(exampleBlock(hasSession))}
              >
                <Copy />
                Colar exemplo
              </button>
            </div>
            <ExportPreview session={hasSession} />
            <div className="rs-fields">
              {inputs.map((name, i) => (
                <label key={name} className={i === 2 ? 'rs-full' : undefined}>
                  {name}
                  <input
                    type="text"
                    value={example ? '•••••••••' : ''}
                    placeholder="Apenas <EXEMPLO>"
                    autoComplete="off"
                    spellCheck={false}
                    readOnly
                    onPaste={(e) => {
                      e.preventDefault()
                      importExample(e.clipboardData.getData('text/plain'))
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Delete' || e.key === 'Backspace') setExample(false)
                    }}
                  />
                </label>
              ))}
            </div>
            {example && (
              <span className="rs-inline rs-good" role="status">
                <ShieldCheck />
                Bloco de demonstração reconhecido.
              </span>
            )}
            {hasSession && (
              <label>
                Expiração AWS · Brasília (UTC−03:00)
                <input
                  type="datetime-local"
                  value={expires}
                  onChange={(e) => {
                    setExpires(e.target.value)
                    setError('')
                  }}
                />
              </label>
            )}
            {!hasSession && <p className="rs-meta">Perfil de longa duração, sem expiração declarada.</p>}
            <label className="rs-inline">
              <input
                type="checkbox"
                checked={includeLocal}
                onChange={(e) => {
                  setIncludeLocal(e.target.checked)
                  setError('')
                }}
              />
              Limitar o tempo de uso local
            </label>
          </>
        )}
        {(onlyLocal || includeLocal) && (
          <>
            <label>
              Prazo local de uso · Brasília (UTC−03:00)
              <input
                type="datetime-local"
                value={until}
                onChange={(e) => {
                  setUntil(e.target.value)
                  setError('')
                }}
              />
            </label>
            <div className="rs-inline">
              {[5, 30, 60].map((duration) => (
                <button
                  type="button"
                  key={duration}
                  className="btn small"
                  onClick={() => {
                    setUntil(localField(now + duration * minute))
                    setError('')
                  }}
                >
                  +{duration} min
                </button>
              ))}
            </div>
            <p className="rs-meta">
              O limite local restringe o uso no Orca. A validade da AWS permanece independente e prevalece o
              primeiro vencimento.
            </p>
            {localIsLater && (
              <div className="notice warn">
                <CircleAlert />A expiração da AWS ocorre antes do prazo local.
              </div>
            )}
            {onlyLocal && live && (
              <p className="rs-meta">
                Um prazo menor limita também as execuções em andamento. Alterar o limite para mais tarde só
                vale nos próximos inícios.
              </p>
            )}
          </>
        )}
        {!onlyLocal && (
          <div className="rs-info rs-note">
            <LockKeyhole />
            <span>
              No Orca, a referência ficaria no cofre do sistema. A demonstração guarda apenas metadados em
              memória.{' '}
              {live
                ? 'As execuções atuais continuam na versão anterior.'
                : 'Nenhuma execução será iniciada automaticamente.'}
            </span>
          </div>
        )}
        {error && (
          <div className="notice error" role="alert">
            <CircleAlert />
            {error}
          </div>
        )}
      </form>
    </Modal>
  )
}

function Databases({ query, openRun, go, back }: ResourcesProps & { back: (id?: string) => void }) {
  const { runs, containers, tunnels, profiles, docker } = useRuntime()
  const active = runs.filter(inUse)
  const host = bridge.listPorts().find((p) => p.ownerId === 'pg-local')
  const rows = [
    ...(host
      ? [
          {
            scope: 'LOCAL',
            name: host.owner,
            port: host.port,
            context: 'Banco existente no host',
            available: true,
            status: 'Porta aberta',
            refs: active.filter((r) => r.db === 'local'),
            action: () => go('Portas'),
            label: 'Ver portas',
          },
        ]
      : []),
    ...containers
      .filter((c) => c.image.startsWith('postgres:'))
      .map((c) => ({
        scope: c.id === 'pg-test' ? 'TESTE' : 'LOCAL',
        name: c.name,
        port: c.ports[0]?.host,
        context: c.shared ? 'OrbStack · Compartilhado' : 'OrbStack · Isolado',
        available: docker && c.running,
        status: !docker ? 'Não verificado' : c.running ? c.health : 'Parado',
        refs: active.filter((r) => r.container === c.id),
        action: () => back(c.id),
        label: 'Ver container',
      })),
    ...tunnels.map((t) => ({
      scope: 'REMOTO',
      name: t.target,
      port: t.port,
      context: t.type + ' · ' + profiles.find((p) => p.id === t.profile)?.name,
      available: t.connected && t.reachable,
      status: !t.connected ? 'Sem túnel' : t.reachable ? 'Acessível' : 'Inacessível',
      refs: active.filter((r) => r.tunnel === t.id),
      action: () => go('Túneis'),
      label: 'Ver túneis',
    })),
  ].filter((row) =>
    matches(
      query,
      row.name,
      row.scope,
      row.context,
      row.port,
      row.refs.map((r) => r.name),
    ),
  )
  return (
    <div className="rs-banks">
      <div className="rs-tools">
        <strong className="rs-inline">
          <Database />
          Bancos e conexões
        </strong>
        <button className="btn small" onClick={() => back()}>
          <Box />
          Voltar aos containers
        </button>
      </div>
      <div className="rs-grid rs-head">
        <span>Banco / escopo</span>
        <span>Endpoint local</span>
        <span>Dependentes diretos</span>
        <span />
      </div>
      {rows.map((row) => (
        <div key={row.name + row.port} className="rs-grid rs-row">
          <div>
            <strong>{row.name}</strong>
            <div className="rs-inline rs-meta">
              <Badge tone={row.scope === 'REMOTO' ? 'purple' : row.scope === 'TESTE' ? 'blue' : 'green'}>
                {row.scope}
              </Badge>
              {row.context}
            </div>
          </div>
          <div>
            <span className="rs-inline mono">
              {row.port ? '127.0.0.1:' + row.port : 'Sem publicação'}
              {row.available && row.port && (
                <IconButton
                  label="Copiar endpoint"
                  onClick={() => copyText('127.0.0.1:' + row.port, 'Endpoint copiado.')}
                >
                  <Copy />
                </IconButton>
              )}
            </span>
            <Signal tone={row.available ? 'good' : 'dim'}>{row.status}</Signal>
          </div>
          <RefLinks runs={row.refs} view={openRun} />
          <button className="rs-link" onClick={row.action}>
            {row.label}
          </button>
        </div>
      ))}
      {!rows.length && <NoResults />}
      <div className="rs-policy rs-meta">
        <Database />
        Para trocar o banco, abra a execução vinculada e reinicie com o novo alvo.
      </div>
    </div>
  )
}

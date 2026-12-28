import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from 'zustand'
import * as Popover from '@radix-ui/react-popover'
import {
  Activity,
  AlertTriangle,
  Box,
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleDot,
  CloudOff,
  CodeXml,
  CornerUpLeft,
  FolderGit2,
  GitFork,
  HardDrive,
  Layers3,
  LoaderCircle,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Server,
  Terminal,
  Unplug,
  Wrench,
  X,
} from 'lucide-react'
import { version, type Scope } from '../native/model.ts'
import { bridge, currentWorkspace, contextLabel } from './bridge.ts'
import { preference, remember } from './preferences.ts'
import { matches, rows, type Entry, type Page } from './rows.ts'
import { Details, stamp } from './Details.tsx'
import './base.css'
import { Manage } from './Manage.tsx'
import './layout.css'
import './manage.css'

const tabs = [
  { id: 'runtime', label: 'Aplicações', icon: Activity },
  { id: 'ports', label: 'Portas', icon: Plug },
  { id: 'docker', label: 'Containers', icon: Box },
  { id: 'tool', label: 'Ferramentas', icon: Wrench },
  { id: 'workspace', label: 'Workspaces', icon: Layers3 },
] as const
const scopes = {
  workspace: 'Este workspace',
  project: 'Este projeto',
  host: 'Todo o Mac',
  unlinked: 'Sem vínculo',
}
const pages = tabs.map((t) => t.id)
function Line({ row, select }: { row: Entry; select: () => void }) {
  const Icon = row.container
    ? Box
    : !row.run
      ? FolderGit2
      : row.run.category === 'tool'
        ? Wrench
        : row.run.kind === 'node'
          ? Braces
          : row.run.kind === 'python'
            ? CodeXml
            : row.run.kind === 'tunnel'
              ? Radio
              : Server
  return (
    <button
      className={'row ' + row.tone}
      onClick={select}
      title={[row.label, row.meta, row.state, row.extra].join(' · ')}
    >
      <span className="glyph">
        <Icon />
      </span>
      <span className="row-main">
        <b>{row.label}</b>
        <small>{row.meta}</small>
      </span>
      <span className="side">
        <span className="status">
          <i />
          {row.state}
        </span>
        <code>{row.extra}</code>
      </span>
      <ChevronRight className="more" />
    </button>
  )
}
function VersionInfo({ worker }: { worker?: string }) {
  const dev = version.includes('-dev.')
  return (
    <Popover.Root>
      <Popover.Trigger
        className="version-info"
        aria-label={'Sobre o Doca v' + version}
        title="Ver versões do painel e do worker"
      >
        <span>{dev ? 'Dev ' + version : 'v' + version}</span>
        <ChevronDown />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="versions" sideOffset={6} collisionPadding={8} aria-label="Sobre o Doca">
          <div>
            <b>{dev ? 'Doca em desenvolvimento' : 'Doca estável'}</b>
            <Popover.Close className="icon" aria-label="Fechar versões">
              <X />
            </Popover.Close>
          </div>
          <dl>
            <dt>Painel</dt>
            <dd>v{version}</dd>
            <dt>Worker</dt>
            <dd>{worker ? 'v' + worker : 'Sem resposta'}</dd>
          </dl>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
function App() {
  const { data, context, scope, loading, error, auto, contextIssue } = useStore(bridge.store)
  const [now, clock] = useState(Date.now)
  const [page, go] = useState<Page>('runtime')
  const [query, search] = useState('')
  const [manage, showManage] = useState<string | undefined>()
  const [picked, open] = useState('')
  const [collapsed, collapse] = useState(() => preference('collapse', false))
  const searchRef = useRef<HTMLInputElement>(null)
  const active = currentWorkspace(data, context)
  const tab = tabs.find((t) => t.id === page)!
  const stale = data && (now - data.at > 30000 || !!error)
  const changeScope = (scope: Scope) => {
    bridge.store.setState({ scope })
    open('')
    search('')
  }
  const entries = useMemo(() => (data ? rows(data, scope, active, page) : []), [data, scope, active, page])
  const found = entries.filter((e) =>
    matches([e.label, e.meta, e.extra, e.state, e.search].join(' '), query.trim()),
  )
  const selected = found.find((r) => r.id === picked)
  const local = scope === 'project' || scope === 'workspace'
  const outside = local && (!active?.local || active.home || !active.exists) && page !== 'workspace'
  const problem = error ?? contextIssue
  const noDocker = page === 'docker' && data && !data.docker.available
  const workspaceKey = context?.workspaceId ?? active?.id
  const current = contextLabel(active)
  useEffect(() => bridge.start(), [])
  useEffect(() => {
    const id = setInterval(() => clock(Date.now()), 3000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    // Discard pending plans and protected fields before acting in another context.
    showManage(undefined)
  }, [workspaceKey, !!data, error?.access, contextIssue?.access])
  useEffect(() => {
    open('')
    search('')
  }, [workspaceKey, page])
  useEffect(() => {
    if (picked && !selected) open('')
  }, [picked, selected])
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (
        document.querySelector('.versions') ||
        manage !== undefined ||
        picked ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return
      if (e.key === '/' && document.activeElement !== searchRef.current) {
        e.preventDefault()
        searchRef.current?.focus()
      }
      if (e.key === 'Escape' && query) search('')
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [picked, query, manage])
  return (
    <main>
      <header className="top">
        <span className="brand">
          <Activity />
        </span>
        <h1>Doca</h1>
        <VersionInfo worker={error ? error.mismatch : data?.version} />
        <span className="spacer" />
        {data && !error && (
          <button
            className="launch"
            title="Execuções e receitas"
            aria-label="Execuções e receitas"
            onClick={() => showManage('')}
          >
            <Play />
            <span>Executar</span>
          </button>
        )}
        <button
          className="icon"
          onClick={() => {
            bridge.store.setState({ auto: !auto })
            if (!auto) bridge.refresh()
          }}
          title={auto ? 'Pausar atualização automática' : 'Retomar atualização automática'}
          aria-label={auto ? 'Pausar atualização automática' : 'Retomar atualização automática'}
        >
          {auto ? <Pause /> : <Play />}
        </button>
        <button
          className="icon"
          onClick={loading ? bridge.cancel : bridge.refresh}
          title={loading ? 'Cancelar coleta' : 'Atualizar agora'}
          aria-label={loading ? 'Cancelar coleta' : 'Atualizar agora'}
        >
          {loading ? <LoaderCircle className="spin" /> : <RefreshCw />}
        </button>
      </header>
      <div className="context">
        <label className="select">
          {scope === 'host' ? <HardDrive /> : scope === 'unlinked' ? <Unplug /> : <GitFork />}
          <select
            value={scope}
            aria-label="Escopo"
            onChange={(e) => changeScope(e.currentTarget.value as Scope)}
          >
            {Object.entries(scopes).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown />
        </label>
        {!local && active ? (
          <button
            type="button"
            className="back-workspace"
            aria-label="Voltar a este workspace"
            title={'Voltar ao workspace · ' + current}
            onClick={() => changeScope('workspace')}
          >
            <CornerUpLeft aria-hidden="true" />
            <span className="context-name" title={active.path}>
              {current}
            </span>
          </button>
        ) : (
          <span className="context-name" title={active?.path}>
            {scope === 'host' ? 'Host local' : scope === 'unlinked' ? 'Sem projeto' : current}
          </span>
        )}
      </div>
      <nav aria-label="Recursos">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-pressed={page === id}
            title={label}
            aria-label={label}
            onClick={() => go(id)}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
              const next =
                (pages.indexOf(id) + (e.key === 'ArrowLeft' ? -1 : 1) + pages.length) % pages.length
              go(pages[next])
              ;(e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus()
            }}
          >
            <Icon />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="tools">
        <label>
          <Search />
          <input
            ref={searchRef}
            type="search"
            placeholder="Buscar nome, PID, branch ou porta"
            aria-label="Buscar"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query ? (
            <button aria-label="Limpar busca" onClick={() => search('')}>
              <X />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </label>
      </div>
      <div className="body">
        {problem && (
          <aside role="alert">
            <CloudOff />
            <div>
              <b>{problem.title}</b>
              <p>{problem.detail}</p>
              <button className="link" onClick={bridge.refresh}>
                Tentar novamente
              </button>
            </div>
          </aside>
        )}
        {stale && (
          <aside role="status">
            <AlertTriangle />
            Dados desatualizados · {stamp(data.at)}
          </aside>
        )}
        {data && data.warnings.length > 0 && (
          <details className="warning">
            <summary>
              <AlertTriangle />
              Coleta parcial · {data.warnings.length} {data.warnings.length === 1 ? 'aviso' : 'avisos'}
              <ChevronDown />
            </summary>
            {data.warnings.map((w, i) => (
              <p key={i}>
                <b>{w.source}.</b> {w.reason} {w.action}
              </p>
            ))}
          </details>
        )}
        {data && (
          <>
            <div className="heading">
              <h2>{tab.label}</h2>
              <span>
                {found.length}
                {query ? ' de ' + entries.length : ''}
              </span>
              <span className="spacer" />
              <small>
                {page === 'docker'
                  ? data.docker.engine
                  : scope === 'host'
                    ? 'Todos os projetos'
                    : scope === 'unlinked'
                      ? 'Sem vínculo'
                      : (active?.git?.branch ?? active?.branch ?? '')}
              </small>
            </div>
            {scope === 'host' && !collapsed && (
              <p className="caption">
                Inventário do host compartilhado entre janelas. Os filtros são locais.
              </p>
            )}
            {page === 'ports' && !collapsed && (
              <p className="caption">
                Donos dos listeners TCP e publicações do Docker. Uma porta publicada também pode aparecer no
                processo do engine.
              </p>
            )}
            {page === 'workspace' && !collapsed && (
              <p className="caption">Sessões e terminais do Orca. Uma aba aberta pode estar ociosa.</p>
            )}
            {found.map((row) => (
              <Line key={row.id} row={row} select={() => open(row.id)} />
            ))}
            {!found.length && (
              <section className="empty">
                <Terminal />
                <h3>
                  {query
                    ? 'Sem resultados'
                    : noDocker
                      ? 'Docker indisponível'
                      : outside
                        ? active?.home
                          ? 'Pasta pessoal'
                          : !active
                            ? 'Workspace não identificado'
                            : active.local
                              ? 'Pasta inacessível'
                              : 'Host não verificado'
                        : data.warnings.some((w) => w.source === 'macOS')
                          ? 'Leitura incompleta'
                          : 'Nenhum item neste escopo'}
                </h3>
                <p>
                  {query
                    ? 'Tente outro filtro.'
                    : noDocker
                      ? 'Confira o engine e o contexto local.'
                      : outside
                        ? active?.home
                          ? 'A raiz pessoal não agrupa os projetos do Mac. Abra um checkout ou consulte o host inteiro.'
                          : 'Selecione um workspace local no Orca ou consulte o host inteiro.'
                        : scope === 'host'
                          ? 'Atualize para repetir a coleta.'
                          : 'Veja os demais projetos ou repita a coleta.'}
                </p>
                <button
                  className="action"
                  onClick={() =>
                    query ? search('') : scope === 'host' || noDocker ? bridge.refresh() : changeScope('host')
                  }
                >
                  {query ? 'Limpar busca' : scope === 'host' || noDocker ? 'Atualizar' : 'Ver todo o Mac'}
                </button>
              </section>
            )}
          </>
        )}
        {!data && !problem && (
          <section className="empty">
            <CircleDot />
            <p>{loading ? 'Consultando o host local…' : 'Coleta interrompida'}</p>
            {!loading && (
              <button className="action" onClick={bridge.refresh}>
                Atualizar
              </button>
            )}
          </section>
        )}
      </div>
      <footer>
        <span aria-live="polite">
          {data
            ? stamp(data.at) + ' · ' + (auto ? '10 s' : 'Pausado')
            : loading
              ? 'Coletando…'
              : 'Sem coleta'}
        </span>
        <span className="spacer" />
        {data && <small>{data.elapsed} ms</small>}
        <button
          className="icon"
          title={collapsed ? 'Mostrar orientações' : 'Ocultar orientações'}
          aria-label={collapsed ? 'Mostrar orientações' : 'Ocultar orientações'}
          onClick={() => {
            collapse(!collapsed)
            remember('collapse', !collapsed)
          }}
        >
          {collapsed ? <ChevronsRight /> : <ChevronsLeft />}
        </button>
      </footer>
      {selected && data && (
        <Details
          row={selected}
          data={data}
          close={() => open('')}
          manage={(id) => {
            open('')
            showManage(id)
          }}
        />
      )}
      {data && manage !== undefined && (
        <Manage focusId={manage} data={data} active={active} close={() => showManage(undefined)} />
      )}
    </main>
  )
}
if (!('orca' in globalThis) && preference<string>('theme', 'dark') === 'light')
  document.documentElement.classList.add('light')
createRoot(document.getElementById('root')!).render(<App />)

import { useState, useRef, useEffect } from 'react'
import {
  Play,
  Square,
  RotateCw,
  GitBranch,
  ChevronDown,
  MoreHorizontal,
  Clock3,
  Link2,
  ExternalLink,
  Columns3,
  Cloud,
  Monitor,
  FlaskConical,
  Copy,
  Terminal,
  Database,
  FolderOpen,
  ArrowDown,
  ArrowUp,
  X,
  KeyRound,
  ListFilter,
  RefreshCw,
  Check,
  ShieldCheck,
  PanelBottom,
  TriangleAlert,
} from 'lucide-react'
import { priority, needsRenewal, accessList } from './leases'
import { type Run, remaining, alive } from './model'
import {
  type Controls,
  RuntimeIcon,
  SearchField,
  Empty,
  duration,
  matches,
  endpoint,
  seedFrom,
  usePref,
} from './shared'
import { Status, Item, Pop, copyText } from './ui'
import { Dock } from './Dock'
type Args = { c: Controls; r: Run }
export type Filters = Record<string, string>
const columns = [
  'Serviço',
  'Projeto',
  'Branch',
  'Ambiente',
  'Estado',
  'Porta',
  'Ativo há',
  'CPU',
  'Memória',
  'AWS',
  'Origem',
  'Controle',
]
const baseCols = ['Serviço', 'Branch', 'Ambiente', 'Estado', 'Porta', 'Ativo há', 'AWS']
function data(c: Controls, r: Run) {
  const w = c.s.worktrees.find((x) => x.id === r.worktree)
  const p = c.s.profiles.find((x) => x.id === r.profile)
  return {
    Serviço: r.name,
    Projeto: w?.project || 'Sem vínculo',
    Branch: w?.branch || w?.repo || '—',
    Ambiente: r.env,
    Estado: r.state,
    Porta: r.port || 0,
    'Ativo há': alive(r) ? c.s.now - r.started : 0,
    CPU: r.cpu,
    Memória: r.memory,
    AWS: priority(c.s, r)?.deadline ?? Infinity,
    Origem: r.origin,
    Controle: r.managed ? 'Gerenciado' : 'Observado',
    Worktree: w?.id || '',
    extra: [
      r.path,
      r.id,
      r.runtime,
      r.version,
      p?.name,
      ...accessList(c.s, r).map((a) => c.s.profiles.find((p) => p.id === a.profile)?.name),
      r.processes.map((z) => z.name + ' ' + z.pid).join(' '),
      r.port ? ':' + r.port : '',
    ].join(' '),
  }
}
type Key = keyof ReturnType<typeof data>
export function RunMenu({ r, c }: Args) {
  const live = alive(r)
  const canOpen = r.port && r.processes.some((p) => p.port === r.port)
  const busy = ['Iniciando', 'Preparando', 'Parando'].includes(r.state)
  const p = needsRenewal(c.s, r)
  return (
    <Pop
      width={235}
      trigger={
        <button
          className="icon-btn row-menu"
          aria-label={'Ações de ' + r.name + (r.port ? ' ' + r.port : '')}
        >
          <MoreHorizontal />
        </button>
      }
    >
      <div className="menu-head">
        {r.name} {r.port ? '· :' + r.port : ''}
      </div>
      <Item onClick={() => c.openRun(r.id, 'Resumo')}>
        <PanelBottom />
        Ver detalhes
      </Item>
      {r.managed ? (
        !busy ? (
          <>
            {r.state !== 'Falha ao parar' &&
              (p ? (
                <Item onClick={() => c.renew(p.id)}>
                  <KeyRound />
                  Atualizar credencial
                </Item>
              ) : (
                <Item onClick={() => c.action(r, 'restart')}>
                  {live ? <RotateCw /> : <Play />}
                  {live ? 'Reiniciar' : 'Iniciar'}
                </Item>
              ))}
            {live && (
              <Item onClick={() => c.action(r, 'stop')}>
                <Square />
                {r.state === 'Falha ao parar' ? 'Tentar parar novamente' : 'Parar'}
              </Item>
            )}
            {r.state !== 'Falha ao parar' && (
              <Item onClick={() => c.launch(seedFrom(r))}>
                <Database />
                Trocar banco ou ambiente
              </Item>
            )}
          </>
        ) : (
          <div className="menu-head">Aguarde a transição terminar</div>
        )
      ) : (
        <>
          {!r.tool && (
            <Item onClick={() => c.link(r)}>
              <Link2 />
              {r.worktree ? 'Alterar vínculo' : 'Vincular a projeto'}
            </Item>
          )}
          <Item onClick={() => c.action(r, 'takeover')}>
            <ShieldCheck />
            Sobre assumir controle
          </Item>
        </>
      )}
      <hr />
      {canOpen && (
        <>
          <Item onClick={() => c.preview(r)}>
            <ExternalLink />
            Abrir URL simulada
          </Item>
          <Item onClick={() => copyText(endpoint(r), 'Endpoint copiado', r.id)}>
            <Copy />
            Copiar endpoint
          </Item>
        </>
      )}
      <Item onClick={() => copyText(r.command, 'Comando de execução copiado', r.id)}>
        <Terminal />
        Copiar comando de execução
      </Item>
      <Item onClick={() => c.action(r, 'tree')}>
        <FolderOpen />
        Abrir pasta de origem
      </Item>
      <Item onClick={() => c.action(r, 'source')}>
        <Terminal />
        Terminal de origem
      </Item>
    </Pop>
  )
}
function Cell({ column, c, r }: { column: Key } & Args) {
  const d = data(c, r)
  const live = alive(r)
  const lease = priority(c.s, r)
  const p = c.s.profiles.find((p) => p.id === lease?.profile)
  const listener = r.processes.some((x) => x.port === r.port) && !!r.port
  const Env = r.env === 'Local' ? Monitor : r.env === 'Teste' ? FlaskConical : Cloud
  const rem = lease?.deadline == null ? undefined : lease.deadline - c.s.now
  const localLimit = lease?.localDeadline != null && lease.localDeadline === lease.deadline
  const until = localLimit && rem != null && rem <= 0 ? 'Vencido' : remaining(lease?.deadline, c.s.now)
  const count = r.processes.length - 1
  switch (column) {
    case 'Serviço':
      return (
        <div className="row service">
          <RuntimeIcon r={r} />
          <div className="svc-text">
            <strong>
              {r.name}
              {r.origin === 'IA' && (
                <span className="agent-flag" title="Iniciado por agente">
                  IA
                </span>
              )}
              {r.cpu >= 90 && <TriangleAlert className="cpu-alert" aria-label="Carga elevada" />}
            </strong>
            <small>
              {r.runtime}
              {r.processes[0] ? ' · PID ' + r.processes[0].pid : ''}
              {count > 0 && (
                <span title={count === 1 ? '1 processo filho' : count + ' processos filhos'}>+{count}</span>
              )}
            </small>
          </div>
        </div>
      )
    case 'Branch':
      return d.Branch === '—' ? (
        <span className="dim">Sem vínculo</span>
      ) : (
        <div className="row tree-name" title={d.Projeto + ' · ' + r.path}>
          <GitBranch />
          <span>{d.Branch}</span>
        </div>
      )
    case 'Ambiente':
      return (
        <div className="row env" title={r.env}>
          <Env />
          {r.env === 'Develop remoto' ? 'Develop' : r.env}
        </div>
      )
    case 'Estado':
      return <Status state={r.state} />
    case 'Porta':
      return listener ? (
        <button className="port" onClick={() => c.preview(r)} title="Abrir URL simulada">
          :{r.port}
          <ExternalLink />
        </button>
      ) : (
        <span className="dim" title={r.port ? 'Porta configurada sem listener' : 'Sem porta'}>
          —
        </span>
      )
    case 'Ativo há':
      return live ? duration(d[column]) : '—'
    case 'CPU':
      return live ? (
        <span className={r.cpu >= 90 ? 'cpu-alert' : ''}>{r.cpu.toFixed(1).replace('.', ',')}%</span>
      ) : (
        '—'
      )
    case 'Memória':
      return live ? r.memory + ' MB' : '—'
    case 'AWS':
      return p ? (
        <button
          className={
            'expires ' + (rem != null && rem <= 0 ? 'expired' : rem != null && rem <= 600000 ? 'soon' : '')
          }
          onClick={() => c.impact(r)}
          title={
            p.name + ' · v' + lease?.profileVersion + (localLimit ? ' · Prazo local' : '') + ' · ' + until
          }
        >
          <Clock3 />
          {rem == null ? p.name : (localLimit ? 'Local · ' : lease?.database ? 'BD · ' : '') + until}
        </button>
      ) : (
        <span className="dim">—</span>
      )
    default:
      return d[column]
  }
}
export function Overview({
  c,
  query,
  setQuery,
  filters,
  setFilters,
  sel,
  tab,
  setTab,
  close,
  compact,
}: {
  c: Controls
  query: string
  setQuery: (q: string) => void
  filters: Filters
  setFilters: (f: Filters) => void
  sel?: string
  tab: string
  setTab: (t: string) => void
  close: () => void
  compact: boolean
}) {
  const [cols, setCols] = usePref('columns', baseCols)
  const presets: Record<string, string[]> = {
    Padrão: baseCols,
    Consumo: ['Serviço', 'Branch', 'Estado', 'Porta', 'Ativo há', 'CPU', 'Memória'],
    Origem: ['Serviço', 'Projeto', 'Branch', 'Estado', 'Origem', 'Controle'],
  }
  const [special, setSpecial] = useState(c.s.scenario === 'Carga elevada')
  const viewed = special ? presets.Consumo : cols
  const changeCols = (next: string[]) => {
    setSpecial(false)
    setCols(next)
  }
  const [sort, setSort] = useState<{ key: Key; dir: number }>()
  const [tools, toggleTools] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const selected = c.s.runs.find((r) => r.id === sel)
  const [hostWidth, setWidth] = useState(0)
  const [full, max] = useState(false)
  const [height, resize] = useState<number>()
  useEffect(() => {
    const obs = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width))
    if (grid.current) obs.observe(grid.current)
    return () => obs.disconnect()
  }, [])
  const small = compact || (hostWidth > 0 && hostWidth < 620)
  const filterKeys: Key[] = ['Projeto', 'Worktree', 'Ambiente', 'Origem', 'Controle', 'Estado']
  const available = c.s.runs.filter(
    (r) => (!r.ignored || sel === r.id) && (!r.tool || tools || !!query || sel === r.id),
  )
  const count = Object.values(filters).filter(Boolean).length
  const filtered = available.filter((r) => {
    const cur = data(c, r)
    return (
      matches(query, ...Object.values(cur)) && filterKeys.every((k) => !filters[k] || filters[k] === cur[k])
    )
  })
  if (sort)
    filtered.sort((a, b) => {
      const x = data(c, a)[sort.key],
        y = data(c, b)[sort.key]
      return (
        sort.dir *
        (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)))
      )
    })
  const visible = columns.filter((col) => viewed.includes(col)) as Key[]
  const reset = () => {
    setFilters({})
    setQuery('')
  }
  const narrowCols = viewed.length <= 7 && visible.every((v) => baseCols.includes(v))
  const show = visible.filter(
    (k) =>
      !narrowCols ||
      !hostWidth ||
      !(
        (hostWidth < 920 && k === 'Ativo há') ||
        (hostWidth < 800 && k === 'Ambiente') ||
        (hostWidth < 690 && k === 'Branch')
      ),
  )
  const current = selected && filtered.some((r) => r.id === sel)
  const onSelect = (r: Run) => {
    if (r.id === sel && small) close()
    else c.openRun(r.id, tab)
  }
  useEffect(() => {
    if (sel && grid.current) {
      grid.current.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
    }
  }, [sel, small])
  function keyHandler(e: React.KeyboardEvent, r: Run) {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(r)
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const next =
        e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
      if (next instanceof HTMLElement) {
        next.focus()
        const other = filtered[filtered.indexOf(r) + (e.key === 'ArrowDown' ? 1 : -1)]
        if (other) c.openRun(other.id, tab)
      }
    }
  }
  const filterPop = (
    <Pop
      width={295}
      trigger={
        <button className={'btn filter-toggle ' + (count ? 'enabled' : '')} aria-label="Filtros">
          <ListFilter />
          <span>Filtros</span>
          {count > 0 && <b>{count}</b>}
        </button>
      }
    >
      <div className="stack form-menu">
        <div className="row between">
          <strong>Filtrar execuções</strong>
          <button className="text-link" onClick={reset}>
            Limpar
          </button>
        </div>
        {filterKeys.map((k) => (
          <label key={k}>
            {k}
            <select
              value={filters[k] || ''}
              onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}
            >
              <option value="">Todos</option>
              {[...new Set(available.map((r) => data(c, r)[k]))].filter(Boolean).map((v) => {
                const w = c.s.worktrees.find((x) => x.id === v)
                return (
                  <option key={v} value={v}>
                    {k === 'Worktree' && w ? w.project + ' / ' + (w.branch || w.repo) : v}
                  </option>
                )
              })}
            </select>
          </label>
        ))}
        <label className="row">
          <input type="checkbox" checked={tools} onChange={() => toggleTools(!tools)} />
          Mostrar ferramentas de IA
        </label>
        <Item className="btn primary" onClick={() => {}}>
          Concluir
        </Item>
      </div>
    </Pop>
  )
  const columnPop = (
    <Pop
      width={210}
      trigger={
        <button className="btn cols-toggle" aria-label="Exibir colunas">
          <Columns3 />
          <span>Colunas</span>
          <ChevronDown />
        </button>
      }
    >
      <div className="menu-head">Visualizações rápidas</div>
      {Object.entries(presets).map(([k, values]) => (
        <Item key={k} className="between" onClick={() => changeCols(values)}>
          {k}
          {viewed.length === values.length && values.every((v) => viewed.includes(v)) && <Check />}
        </Item>
      ))}
      <hr />
      <div className="menu-head">Colunas visíveis</div>
      {columns.map((k) => (
        <label className="menu-item" key={k} title={k === 'Serviço' ? 'O serviço identifica a execução' : ''}>
          <input
            type="checkbox"
            checked={viewed.includes(k)}
            disabled={k === 'Serviço'}
            onChange={() => changeCols(viewed.includes(k) ? viewed.filter((x) => x !== k) : [...viewed, k])}
          />
          {k}
        </label>
      ))}
      <hr />
      <Item onClick={() => changeCols(baseCols)}>
        <RefreshCw />
        Restaurar padrão
      </Item>
    </Pop>
  )
  return (
    <div
      className={'workspace' + (small ? ' is-small' : '') + (current && full ? ' full-dock' : '')}
      ref={grid}
    >
      <div className="control-strip row">
        <SearchField
          shortcut
          value={query}
          change={setQuery}
          placeholder={small ? 'Buscar execuções' : 'Buscar serviço, branch, PID ou porta'}
        />
        {filterPop}
        {!!(count || query) && (
          <button className="text-link clear-link" onClick={reset}>
            Limpar
          </button>
        )}
        <div style={{ flex: 1 }} />
        {!small && columnPop}
      </div>
      {!!count && (
        <div className="filter-tags row">
          {Object.entries(filters)
            .filter((x) => x[1])
            .map(([k, v]) => (
              <button key={k} className="btn small" onClick={() => setFilters({ ...filters, [k]: '' })}>
                {k} · {k === 'Worktree' ? c.s.worktrees.find((w) => w.id === v)?.branch || v : v}
                <X />
              </button>
            ))}
        </div>
      )}
      <div className="list-scroll">
        {!filtered.length ? (
          <Empty
            title="Nenhuma execução encontrada"
            message="Tente outro termo ou remova os filtros."
            reset={reset}
          />
        ) : small ? (
          <div>
            {filtered.map((r) => (
              <div
                key={r.id}
                role="button"
                aria-selected={sel === r.id}
                className="mini-run"
                onClick={() => onSelect(r)}
                onKeyDown={(e) => keyHandler(e, r)}
                tabIndex={0}
              >
                <Cell r={r} c={c} column="Serviço" />
                <div className="mini-right">
                  <Status state={r.state} />
                  <div className="row" onClick={(e) => e.stopPropagation()}>
                    {r.port && <Cell r={r} c={c} column="Porta" />}
                    {r.profile && <Cell r={r} c={c} column="AWS" />}
                  </div>
                </div>
                <div onClick={(e) => e.stopPropagation()}>
                  <RunMenu r={r} c={c} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <table className="runs">
            <thead>
              <tr>
                {show.map((k, i) => (
                  <th key={k} className={'c' + columns.indexOf(k)}>
                    <button
                      title={'Ordenar por ' + k}
                      onClick={() =>
                        setSort(
                          sort?.key === k && sort.dir === -1
                            ? undefined
                            : { key: k, dir: sort?.key === k ? -1 : 1 },
                        )
                      }
                    >
                      {k}
                      {sort?.key === k ? (
                        sort.dir === 1 ? (
                          <ArrowUp />
                        ) : (
                          <ArrowDown />
                        )
                      ) : i === 0 ? (
                        <ChevronDown />
                      ) : null}
                    </button>
                  </th>
                ))}
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr
                  tabIndex={0}
                  key={r.id}
                  aria-selected={r.id === sel}
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest('button,[role=dialog]')) onSelect(r)
                  }}
                  onKeyDown={(e) => keyHandler(e, r)}
                >
                  {show.map((k) => (
                    <td key={k} className={'c' + columns.indexOf(k)}>
                      <Cell column={k} c={c} r={r} />
                    </td>
                  ))}
                  <td onClick={(e) => e.stopPropagation()}>
                    <RunMenu r={r} c={c} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {current && (
        <Dock
          c={c}
          r={selected}
          tab={tab}
          setTab={setTab}
          height={height}
          full={full}
          toggle={() => max(!full)}
          resize={resize}
          close={() => {
            close()
            max(false)
          }}
        />
      )}
    </div>
  )
}

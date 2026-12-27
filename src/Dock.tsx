import { useEffect, useState, useRef } from 'react'
import {
  Pause,
  Play,
  RotateCw,
  Square,
  X,
  Maximize2,
  Minimize2,
  Copy,
  Search,
  Server,
  Cable,
  KeyRound,
  Link2,
  Terminal,
  Database,
  CheckCircle2,
  CircleAlert,
  Info,
  ChevronRight,
  FolderOpen,
  CornerDownRight,
  TriangleAlert,
} from 'lucide-react'
import { type RuntimeEvent, type Run, dbNames, clock, alive, remaining } from './model'
import { type Controls, Empty, RuntimeIcon, SearchField, matches, endpoint, seedFrom } from './shared'
import { needsRenewal, accessList } from './leases'
import { IconButton, Badge, Status, copyText, toast } from './ui'
type Args = { c: Controls; r: Run }

export function RunButtons({ r, c }: Args) {
  const renewal = needsRenewal(c.s, r)
  const live = alive(r)
  if (!r.managed)
    return !r.worktree && !r.tool ? (
      <button className="btn small" onClick={() => c.link(r)}>
        <Link2 />
        Vincular
      </button>
    ) : (
      <button className="btn small" onClick={() => c.action(r, 'takeover')}>
        Somente leitura
      </button>
    )
  if (['Iniciando', 'Preparando', 'Parando'].includes(r.state)) return <Status state={r.state} />
  return (
    <div className="row svc-actions">
      {r.state !== 'Falha ao parar' &&
        (renewal ? (
          <button className="btn small primary" onClick={() => c.renew(renewal.id)}>
            <KeyRound />
            Atualizar credencial
          </button>
        ) : (
          <button
            className={'btn small ' + (live ? '' : 'primary')}
            onClick={() => c.action(r, 'restart')}
            aria-label={live ? 'Reiniciar' : 'Iniciar'}
          >
            {live ? <RotateCw /> : <Play />}
            <span>{live ? 'Reiniciar' : 'Iniciar'}</span>
          </button>
        ))}
      {live && (
        <button className="btn small svc-stop" onClick={() => c.action(r, 'stop')} aria-label="Parar">
          <Square style={{ fill: 'currentColor', width: 11 }} />
          <span>{r.state === 'Falha ao parar' ? 'Tentar parar' : 'Parar'}</span>
        </button>
      )}
    </div>
  )
}
export function EventList({
  events,
  c,
  links = true,
}: {
  events: RuntimeEvent[]
  c: Controls
  links?: boolean
}) {
  if (!events.length) return <Empty title="Nenhum evento encontrado" />
  return (
    <div className="event-list">
      {events.map((e, i) => {
        const Icon =
          e.level === 'error'
            ? CircleAlert
            : e.level === 'warning'
              ? TriangleAlert
              : e.level === 'success'
                ? CheckCircle2
                : Info
        const target = c.s.runs.find((x) => x.id === e.runId)
        return (
          <div className={'event entry-' + e.level} key={i}>
            <time>{clock(e.time)}</time>
            <Icon />
            <span>{e.message}</span>
            {links && target && (
              <button className="text-link row" onClick={() => c.openRun(target.id, 'Eventos')}>
                {target.name}
                <ChevronRight />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Logs({ r }: { r: Run }) {
  const [held, hold] = useState<string[]>()
  const [q, query] = useState('')
  const [searching, search] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  const src = held ?? r.logs
  const lines = src.filter((l) => matches(q, l))
  useEffect(() => {
    const el = logRef.current
    if (el && !held && !q) el.scrollTop = el.scrollHeight
  }, [lines.length, held, q])
  return (
    <div className="logs">
      <div className="log-controls row">
        {searching && (
          <input
            aria-label="Pesquisar nos logs"
            autoFocus
            placeholder="Filtrar logs"
            value={q}
            onChange={(e) => query(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                search(false)
                query('')
              }
            }}
          />
        )}
        <IconButton
          label={searching ? 'Fechar busca' : 'Pesquisar nos logs'}
          onClick={() => {
            search(!searching)
            query('')
          }}
        >
          {searching ? <X /> : <Search />}
        </IconButton>
        <IconButton
          label={held ? 'Retomar logs' : 'Pausar logs'}
          onClick={() => hold(held ? undefined : [...src])}
        >
          {held ? <Play /> : <Pause />}
        </IconButton>
        <IconButton
          label="Copiar logs"
          onClick={() =>
            lines.length
              ? copyText(lines.join('\n'), 'Logs copiados', r.id)
              : toast('Nenhuma linha para copiar.', 'info')
          }
        >
          <Copy />
        </IconButton>
      </div>
      <div className="log-lines" ref={logRef}>
        {!lines.length ? (
          <Empty title={q ? 'Nenhuma linha encontrada' : 'Ainda não há saída para esta execução'} />
        ) : (
          lines.map((l, i) => {
            const [time, ...rest] = l.split(/\s+/)
            const text = rest.join(' ')
            const type = /falh|erro|diverg|reutilizad/i.test(text)
              ? 'ERROR'
              : /expir|encerr|desconec|aguard|indispon/i.test(text)
                ? 'WARN'
                : /GET |POST /.test(text)
                  ? 'HTTP'
                  : 'INFO'
            return (
              <div className={'log-line lv-' + type} key={i}>
                <time>{time}</time>
                <b>{type}</b>
                <div>
                  {text.split(/(200 OK|127\.0\.0\.1:\d+|\bGET\b|\d+ ms|npm run [\w:-]+)/g).map((piece, k) => (
                    <span
                      key={k}
                      className={
                        piece === '200 OK'
                          ? 'success-txt'
                          : piece === 'GET' || piece.startsWith('npm run')
                            ? 'keyword'
                            : piece.startsWith('127.')
                              ? 'address'
                              : piece.endsWith(' ms')
                                ? 'dim'
                                : ''
                      }
                    >
                      {piece}
                    </span>
                  ))}
                </div>
              </div>
            )
          })
        )}
        {held && <span className="dim">Exibição pausada</span>}
      </div>
    </div>
  )
}
function Summary({ c, r }: Args) {
  const w = c.s.worktrees.find((w) => w.id === r.worktree)
  const listening = r.processes.some((p) => !!p.port)
  const p = c.s.profiles.find((x) => x.id === r.profile)
  return (
    <div className="details summary">
      <div className="fact-grid">
        <div>
          <b>Execução</b>
          <span>{r.id}</span> <Status state={r.state} />
        </div>
        <div>
          <b>Controle</b>
          {r.managed ? 'Gerenciado' : 'Observado'} · {r.origin}
        </div>
        <div>
          <b>Contexto</b>
          {w
            ? w.project + ' / ' + (w.branch || 'Sem Git') + (w.commit ? ' · ' + w.commit : '')
            : 'Sem vínculo'}{' '}
          · {r.env}
        </div>
        <div>
          <b>Processos</b>
          {r.processes.length} ativos · {r.cpu.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% CPU ·{' '}
          {r.memory} MB
        </div>
        <div>
          <b>Porta</b>
          {listening ? (
            <button className="text-link mono" onClick={() => c.preview(r)}>
              {endpoint(r)}
            </button>
          ) : r.port ? (
            'Sem listener'
          ) : (
            'Não se aplica'
          )}
        </div>
        <div>
          <b>Prontidão</b>
          {r.state === 'Pronto'
            ? r.port
              ? 'GET /health · 200 OK'
              : 'Consumidor ativo'
            : r.managed
              ? 'Sem confirmação'
              : 'Não verificada'}
        </div>
        <div>
          <b>Banco</b>
          {dbNames[r.db]}
          {r.managed && (
            <button className="text-link" onClick={() => c.launch(seedFrom(r))}>
              Alterar
            </button>
          )}
        </div>
        <div>
          <b>Perfil AWS</b>
          {p ? p.name + ' · v' + r.profileVersion : 'Não utilizado'}
        </div>
        <div>
          <b>Runtime</b>
          {r.runtime} {r.version}
        </div>
      </div>
      <div className="fact-path row">
        <FolderOpen />
        <button className="mono" onClick={() => c.action(r, 'tree')}>
          {r.path}
        </button>
        <IconButton label="Copiar caminho" onClick={() => copyText(r.path, 'Caminho copiado', r.id)}>
          <Copy />
        </IconButton>
      </div>
      <div className="fact-path row">
        <Terminal />
        <button className="mono" onClick={() => c.action(r, 'source')}>
          {r.command}
        </button>
        <IconButton
          label="Copiar comando de execução"
          onClick={() => copyText(r.command, 'Comando de execução copiado', r.id)}
        >
          <Copy />
        </IconButton>
      </div>
    </div>
  )
}
function Processes({ r }: Args) {
  return r.processes.length ? (
    <div className="details-table">
      <table>
        <thead>
          <tr>
            {['Processo', 'PID', 'Pai', 'Início', 'Porta', 'Host'].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.processes.map((p, i) => (
            <tr key={p.pid}>
              <td>
                <div
                  className="row"
                  style={{ paddingLeft: i ? (p.ppid === r.processes[0].pid ? 13 : 26) : 0 }}
                >
                  {i ? <CornerDownRight /> : <Terminal />}
                  {p.name}
                  {p.start !== r.started && <Badge tone="red">PID reutilizado</Badge>}
                </div>
              </td>
              <td className="mono">{p.pid}</td>
              <td className="mono">{p.ppid}</td>
              <td>{clock(p.start)}</td>
              <td className="mono">{p.port || '—'}</td>
              <td>Mac local</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty title="Nenhum processo ativo" />
  )
}
function Dependencies({ r, c }: Args) {
  const deps = c.s.runs.filter((x) => r.deps.includes(x.id) || x.deps.includes(r.id))
  const p = c.s.profiles.find((x) => x.id === r.profile)
  const t = c.s.tunnels.find((x) => x.id === r.tunnel)
  const lease = accessList(c.s, r).find((x) => x.database)
  const dbCred = c.s.profiles.find((x) => x.id === lease?.profile)
  const box = c.s.containers.find((x) => x.id === r.container)
  const count = c.s.runs.filter((x) => alive(x) && x.container === r.container).length

  return (
    <div className="dependencies">
      {p && (
        <div>
          <KeyRound />
          <b>{p.name}</b>
          <span>
            {alive(r) ? 'Em uso' : 'Versão usada'} · v{r.profileVersion} ·{' '}
            {r.deadline
              ? (r.localDeadline === r.deadline ? 'Prazo local · ' : '') + remaining(r.deadline, c.s.now)
              : 'Sem prazo declarado'}
            {p.version !== r.profileVersion ? ' · Disponível v' + p.version : ''}
          </span>
          <button className="text-link" onClick={() => c.renew(p.id)}>
            Atualizar credencial
          </button>
        </div>
      )}
      {lease && dbCred && (
        <div>
          <Database />
          <b>{dbCred.name}</b>
          <span>
            Banco {lease.source !== r.id ? 'via API' : ''} · v{lease.profileVersion} ·{' '}
            {lease.localDeadline && lease.localDeadline === lease.deadline ? 'Limite local · ' : ''}
            {remaining(lease.deadline, c.s.now)}
            {lease.profileVersion !== dbCred.version ? ' · Disponível v' + dbCred.version : ''}
          </span>
          <button className="text-link" onClick={() => c.renew(dbCred.id)}>
            Atualizar acesso ao banco
          </button>
        </div>
      )}
      {t && (
        <div>
          <Cable />
          <b>Túnel {t.type}</b>
          <span>
            :{t.port} · {t.target} · {t.connected ? 'Conectado' : 'Desconectado'}
          </span>
          <button className="text-link" onClick={() => c.go('Túneis')}>
            Ver túnel
          </button>
        </div>
      )}
      {r.db !== 'none' && (
        <div>
          <Database />
          <b>{dbNames[r.db]}</b>
          <span>
            {box
              ? box.name +
                ' · ' +
                (box.shared ? 'Compartilhado · ' + count + ' em uso' : 'Isolado') +
                ' · ' +
                (c.s.docker ? box.health : 'Docker indisponível')
              : r.db === 'local'
                ? 'localhost:5432'
                : t?.target}
          </span>
          {r.managed && (
            <button className="text-link" onClick={() => c.launch(seedFrom(r))}>
              Trocar banco
            </button>
          )}
        </div>
      )}
      {deps.map((x) => (
        <div key={x.id}>
          <Server />
          <b>{x.name}</b>
          <span>
            {r.deps.includes(x.id) ? 'Dependência' : 'Depende deste serviço'} · {x.state}
          </span>
          <button className="text-link" onClick={() => c.openRun(x.id, 'Resumo')}>
            Ver execução
          </button>
        </div>
      ))}
      {!p && !t && !deps.length && r.db === 'none' && (
        <Empty
          title="Nenhuma dependência registrada"
          message={r.managed ? 'A receita é independente.' : 'O painel observa apenas os processos visíveis.'}
        />
      )}
    </div>
  )
}
const tabs = ['Resumo', 'Processos', 'Logs', 'Dependências', 'Eventos']
export function Dock({
  r,
  c,
  tab,
  setTab,
  height,
  resize,
  full,
  toggle,
  close,
}: Args & {
  tab: string
  setTab: (tab: string) => void
  height?: number
  resize: (n: number) => void
  full: boolean
  toggle: () => void
  close: () => void
}) {
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const ready = r.state === 'Aguardando credencial' && !needsRenewal(c.s, r)
  return (
    <div className="dock" ref={box} style={!full && height ? { height } : undefined}>
      <div
        className="drag-border"
        title="Ajustar altura"
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId) || full) return
          const a = box.current!
          resize(
            Math.max(
              146,
              Math.min(a.getBoundingClientRect().bottom - e.clientY, a.parentElement!.clientHeight * 0.77),
            ),
          )
        }}
      />
      <div className="dock-top">
        <div className="dock-name row">
          <RuntimeIcon r={r} />
          <strong>{r.name}</strong>
          {r.port && <span className="dim mono">:{r.port}</span>}
        </div>
        <div className="dock-tabs" role="tablist" aria-label="Detalhes da execução">
          {tabs.map((x) => (
            <button role="tab" key={x} aria-selected={x === tab} onClick={() => setTab(x)}>
              {x}
              {x === 'Processos' && <span>{r.processes.length}</span>}
            </button>
          ))}
        </div>
        <div className="dock-act row">
          <RunButtons r={r} c={c} />
          <IconButton label={full ? 'Reduzir painel' : 'Expandir painel'} onClick={toggle}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
          <IconButton label="Fechar detalhes" onClick={close}>
            <X />
          </IconButton>
        </div>
      </div>
      {r.cpu >= 90 && (
        <div className="reason">
          <TriangleAlert />
          Carga elevada · {r.cpu.toFixed(1).replace('.', ',')}% de CPU · {r.memory} MB
          <button className="text-link" onClick={() => setTab('Processos')}>
            Ver processos
          </button>
        </div>
      )}
      {r.reason && (
        <div className={'reason ' + (r.state.startsWith('Falh') ? 'bad' : '')}>
          <TriangleAlert />
          {r.reason}
          {r.reason.startsWith('O SSM') && (
            <button className="text-link" onClick={() => c.go('Túneis')}>
              Ver túneis
            </button>
          )}
          {ready && ' · Nova versão disponível. Inicie para retomar.'}
        </div>
      )}
      <div role="tabpanel" className="dock-body" key={r.id + tab}>
        {tab === 'Resumo' ? (
          <Summary r={r} c={c} />
        ) : tab === 'Logs' ? (
          <Logs r={r} />
        ) : tab === 'Processos' ? (
          <Processes r={r} c={c} />
        ) : tab === 'Dependências' ? (
          <Dependencies r={r} c={c} />
        ) : (
          <div className="event-pane">
            <SearchField value={q} change={setQ} placeholder="Buscar eventos da execução" />
            <EventList
              c={c}
              events={c.s.events.filter((e) => e.runId === r.id && matches(q, e.message))}
              links={false}
            />
          </div>
        )}
      </div>
    </div>
  )
}

import { Access, Deadline } from './Access.tsx'
import * as Dialog from '@radix-ui/react-dialog'
import { X, ArrowRight, LoaderCircle, RefreshCw, Play } from 'lucide-react'
import type { Environment, Recipe } from '../native/schema.ts'
import { live } from '../native/control.ts'
import { statusNames, envNames } from './operations.ts'
import { matches } from './rows.ts'
import { useManager, entry, type Args, type Manager } from './manager.ts'
const describe = (r: Recipe) =>
  [
    envNames[r.environment],
    r.port?.value ? 'porta ' + r.port.value : 'sem porta declarada',
    r.health.type === 'http' ? 'HTTP ' + r.health.path : r.health.type === 'tcp' ? 'TCP' : 'processo',
  ].join(' · ')
function Configuration({ m }: { m: Manager }) {
  const { current, draft, review, selected: r, edit, inspect, commit } = m
  if (!draft) return null
  return (
    <>
      <p>
        {current?.mode === 'reviewed'
          ? 'Configuração privada aprovada'
          : 'Candidatas locais • nenhuma partida autorizada'}
      </p>
      {r && (
        <>
          <p className="path">
            {entry(r)} · {r.dir}
          </p>
          <label>
            Ambiente
            <select
              value={r.environment}
              onChange={(e) => edit({ environment: e.target.value as Environment, database: undefined })}
            >
              {Object.entries(envNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Banco
            <select
              value={r.database ?? ''}
              onChange={(e) => edit({ database: e.target.value || undefined })}
            >
              <option value="">Sem banco</option>
              {draft.databases
                .filter((d) => d.environment === r.environment)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id} · {d.protocol} · {d.port}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Referência AWS
            <input
              placeholder="Opcional • alias do perfil"
              value={r.aws ?? ''}
              onChange={(e) => edit({ aws: e.target.value || undefined })}
            />
          </label>
          <p>Para mudar o alvo de uma execução ativa, confirme o reinício no histórico.</p>
        </>
      )}
      {current?.detection && (
        <details>
          <summary>
            Declarações · {current.detection.apps.length} aplicações · {current.detection.stacks.length}{' '}
            stacks
          </summary>
          {current.detection.apps.map((a, i) => (
            <p key={i}>
              {a.dir} · {a.manager ?? a.runtime} {a.version} ·{' '}
              {a.scripts.join(', ') || 'sem script reconhecido'} · {a.review ?? a.selected}
            </p>
          ))}
          {current.detection.stacks.map((s) => (
            <p key={s.file}>
              {s.file} · {s.services.map((x) => x.name).join(', ')}
            </p>
          ))}
        </details>
      )}
      {!draft.recipes.length && (
        <p>Use a CLI do Doca para revisar comandos e importar uma configuração deste checkout.</p>
      )}
      <div className="inline">
        <button className="secondary" onClick={() => inspect('import')}>
          Importar .orca
        </button>
        {draft.recipes.length > 0 && (
          <button className="action" onClick={() => inspect('diff')}>
            Comparar
          </button>
        )}
      </div>
      {review && (
        <div className="card">
          <h3>Revisão privada</h3>
          {review.changes.map((c) => (
            <p key={c.kind + c.id}>
              {c.op} · {c.kind} · {c.id}
            </p>
          ))}
          <p>
            Confira os scripts no checkout. A confirmação autoriza estas receitas pelo painel e por agentes
            locais.
          </p>
          {review.value.config.recipes.map((r) => (
            <p key={r.id}>
              <b>{r.id}</b> · {entry(r)} · {describe(r)}
            </p>
          ))}
          <details>
            <summary>Configuração completa</summary>
            <pre>{JSON.stringify(review.value.config, null, 2)}</pre>
          </details>
          <button className="action" onClick={commit}>
            Aprovar e salvar localmente
          </button>
        </div>
      )}
    </>
  )
}
function History({ m }: { m: Manager }) {
  const { data, runs, run, runId, setRun, reset, current, runAction, preview, logs } = m
  return (
    <>
      {!runs.length && <p>Nenhuma execução do Doca neste checkout.</p>}
      {runs.map((r) => (
        <button
          className="pick"
          key={r.id}
          aria-pressed={runId === r.id}
          onClick={() => {
            setRun(r.id)
            reset()
          }}
        >
          <span>
            {r.recipe} · {r.origin === 'agent' ? 'Agente' : 'Painel'}
          </span>
          <small>
            {statusNames[r.status]} · {new Date(r.created).toLocaleTimeString('pt-BR')}
          </small>
        </button>
      ))}
      {run && (
        <div className="card">
          <h3>
            {run.recipe} · {statusNames[run.status]}
          </h3>
          <p className="path">{run.id}</p>
          <p>
            {envNames[run.environment]} · {run.database ?? 'Sem banco'} ·{' '}
            {run.url ?? (run.port ? 'porta ' + run.port : 'sem porta declarada')}
          </p>
          {run.reason && <p>{run.reason}</p>}
          {run.issue && <aside>{run.issue}</aside>}
          {run.dependencies.map((id) => (
            <p key={id}>Depende de {data.managed?.runs.find((v) => v.id === id)?.recipe ?? id}</p>
          ))}
          {data.managed?.resources
            .filter((u) => run.resourceIds.includes(u.id))
            .map((u) => (
              <p key={u.id}>
                {u.title} · {u.consumers.length} consumidores · transporte{' '}
                {u.transport ? 'ativo' : 'indisponível'} · destino{' '}
                {u.destination === null ? 'não verificado' : u.destination ? 'disponível' : 'indisponível'}
              </p>
            ))}
          {run.profiles.map((p) => (
            <p key={p.version}>
              <Deadline binding={p} />
            </p>
          ))}
          <div className="inline actions">
            {data.managed?.online && (
              <button className="secondary" onClick={() => runAction(run, 'logs')}>
                Logs
              </button>
            )}
            {live(run.status) && data.managed?.online && (
              <button className="secondary danger" onClick={() => runAction(run, 'stop')}>
                Parar
              </button>
            )}
            {current?.mode === 'reviewed' && (
              <button className="secondary" onClick={() => preview(run)}>
                Reiniciar
              </button>
            )}
          </div>
          {logs && (
            <pre>
              {logs
                .map((v) => new Date(v.at).toLocaleTimeString('pt-BR') + ' ' + v.source + ' ' + v.text)
                .join('\n') || 'Sem linhas disponíveis.'}
            </pre>
          )}
        </div>
      )}
    </>
  )
}
export function Manage(props: Args) {
  const m = useManager(props)
  const { close, data } = props
  const {
    projects,
    project,
    key,
    tab,
    filter,
    setFilter,
    busy,
    error,
    notice,
    changeProject,
    changeTab,
    current,
    draft,
    modified,
    recipe,
    choose,
    reset,
    selected: r,
    plan,
    setPlan,
    port,
    setPort,
    branches,
    branch,
    setBranch,
    source,
    setSource,
    tree,
    setTree,
  } = m
  const possible = projects.filter((p) => matches([p.name, p.branch, p.root].join(' '), filter))
  const canStart = current?.mode === 'reviewed' && !modified && !!r
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content className="sheet manage" aria-describedby="run-subtitle">
          <header>
            <Dialog.Title>Execuções</Dialog.Title>
            {busy && <LoaderCircle className="spin" />}
            <Dialog.Close className="icon" aria-label="Fechar">
              <X />
            </Dialog.Close>
          </header>
          <section>
            <p className="note" id="run-subtitle">
              Supervisor{' '}
              {data.managed?.online
                ? data.managed.persistent
                  ? 'dedicado ativo'
                  : 'ativo sob demanda'
                : data.managed?.issue
                  ? 'indisponível'
                  : 'sob demanda'}{' '}
              · neste Mac
            </p>
            <fieldset disabled={busy}>
              <div className="inline">
                <input
                  aria-label="Filtrar projetos"
                  placeholder="Filtrar projeto ou branch"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <button
                  className="icon"
                  title="Descobrir projetos locais"
                  aria-label="Descobrir projetos locais"
                  onClick={m.sync}
                >
                  <RefreshCw />
                </button>
              </div>
              <label>
                Projeto e checkout
                <select value={key} onChange={(e) => changeProject(e.target.value)}>
                  {!possible.some((v) => v.key === key) && (
                    <option value={key}>
                      {possible.length ? 'Escolha um resultado' : 'Nenhum resultado'}
                    </option>
                  )}
                  {possible.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name} {p.branch ? ' · ' + p.branch : ''} · {p.count}{' '}
                      {p.mode === 'reviewed' ? '✓' : ''} — {p.root}
                    </option>
                  ))}
                </select>
              </label>
              {project && <p className="path">{project.root}</p>}
              <div className="modes">
                {(
                  [
                    ['start', 'Executar'],
                    ['runs', 'Histórico'],
                    ['config', 'Receitas'],
                    ['access', 'Acessos'],
                    ['tree', 'Worktree'],
                  ] as const
                ).map(([id, title]) => (
                  <button key={id} aria-pressed={tab === id} onClick={() => changeTab(id)}>
                    {title}
                  </button>
                ))}
              </div>
              {error && <aside role="alert">{error}</aside>}
              {notice && (
                <p role="status" className="positive">
                  {notice}
                </p>
              )}
              {project && (tab === 'start' || tab === 'config') && (
                <label>
                  Receita
                  <select
                    value={recipe}
                    onChange={(e) => {
                      choose(e.target.value)
                      reset()
                    }}
                  >
                    {draft?.recipes.length ? (
                      draft.recipes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.id}
                        </option>
                      ))
                    ) : (
                      <option value="">Nenhuma receita cadastrada</option>
                    )}
                  </select>
                </label>
              )}
              {project && tab === 'start' && (
                <>
                  {r && (
                    <div className="card">
                      <b>{entry(r)}</b>
                      <p>
                        {r.dir} · {describe(r)}
                      </p>
                      <p>
                        Banco • {r.database ?? 'nenhum'} · AWS • {r.aws ?? 'nenhum perfil'}
                      </p>
                      {r.port && r.port.mode !== 'fixed' && (
                        <label>
                          Porta preferida
                          <input
                            type="number"
                            min={1024}
                            max={65535}
                            value={port}
                            placeholder={String(r.port.value)}
                            onChange={(e) => {
                              setPort(e.target.value)
                              setPlan(undefined)
                            }}
                          />
                        </label>
                      )}
                    </div>
                  )}
                  {canStart ? (
                    !plan && (
                      <button className="action" onClick={() => m.preview()}>
                        Revisar partida <ArrowRight />
                      </button>
                    )
                  ) : (
                    <>
                      <p>
                        Revise a configuração local antes de executar. Scripts de projeto usam o acesso do seu
                        usuário.
                      </p>
                      <button className="action" onClick={() => changeTab('config')}>
                        Revisar receitas
                      </button>
                    </>
                  )}
                </>
              )}
              {tab === 'config' && <Configuration m={m} />}
              {project && tab === 'access' && <Access key={key} m={m} data={data} />}
              {tab === 'tree' && branches.length > 0 && (
                <>
                  <label>
                    Branch de origem
                    <select
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value)
                        setTree(undefined)
                      }}
                    >
                      {branches.map((b) => (
                        <option key={b.branch}>{b.branch}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Nova branch
                    <input
                      value={branch}
                      onChange={(e) => {
                        setBranch(e.target.value)
                        setTree(undefined)
                      }}
                    />
                  </label>
                  <p>O checkout atual permanece na mesma branch. O novo diretório será separado.</p>
                  {tree && <p className="path">{tree.path}</p>}
                  {branch && (
                    <button className="action" onClick={m.makeTree}>
                      {tree ? 'Criar worktree' : 'Ver destino'}
                    </button>
                  )}
                </>
              )}
              {tab === 'runs' && <History m={m} />}
              {plan && (
                <div className="card">
                  <h3>Plano de execução</h3>
                  <p>
                    {plan.git?.branch ?? 'Pasta'} · {plan.git?.head.slice(0, 10)}
                  </p>
                  {plan.steps.map((s) => (
                    <div className="step" key={s.recipe.id}>
                      <strong>
                        {s.recipe.id} {s.reuse ? '· reutilizar' : ''}
                      </strong>
                      <p>
                        {entry(s.recipe)} · {s.recipe.runtime} {s.version}
                      </p>
                      <p className="path">{s.dir}</p>
                      <p>
                        {envNames[s.recipe.environment]} · {s.database?.id ?? 'Sem banco'} ·{' '}
                        {s.recipe.aws ?? 'Sem AWS'}
                      </p>
                      {s.profiles.map((p) => (
                        <p key={p.version}>
                          <Deadline binding={p} />
                        </p>
                      ))}
                      {s.port && (
                        <p>
                          {s.requested !== s.port
                            ? 'Conflito em ' +
                              s.requested +
                              (s.ownerPid ? ' (PID ' + s.ownerPid + ')' : '') +
                              ' → '
                            : ''}
                          porta {s.port} · {s.recipe.port?.mode}
                        </p>
                      )}
                      <p>
                        {[
                          ...s.resources.map((v) => v.service),
                          ...(s.database?.tunnel ? ['SSH'] : []),
                          'Critério ' +
                            { process: 'processo ativo', tcp: 'TCP em escuta', http: 'resposta HTTP' }[
                              s.recipe.health.type
                            ],
                        ].join(' · ')}{' '}
                        {s.recipe.health.path}
                      </p>
                    </div>
                  ))}
                  <button className="action" onClick={m.start}>
                    <Play />
                    {plan.restartId ? 'Confirmar reinício' : 'Iniciar'}
                  </button>
                </div>
              )}
            </fieldset>
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

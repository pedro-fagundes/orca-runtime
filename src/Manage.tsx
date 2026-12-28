import { AddRecipe, Routing } from './RecipeEditor.tsx'
import { DatabaseEditor } from './DatabaseEditor.tsx'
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
        {m.modified
          ? 'Alterações em revisão, ainda não aplicadas'
          : current?.mode === 'reviewed'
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
              onChange={(e) =>
                edit({
                  environment: e.target.value as Environment,
                  database: undefined,
                  aws: undefined,
                  needs: [],
                  compose: [],
                })
              }
            >
              {Object.entries(envNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {(r.aws || r.database || r.needs.length > 0 || r.compose.length > 0) && (
            <p>
              Trocar o ambiente limpa as referências de banco, AWS e dependências deste rascunho. Revise as
              novas referências antes de aprovar.
            </p>
          )}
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
          <Routing m={m} recipe={r} />
          <DatabaseEditor key={[r.id, r.environment, r.database].join('/')} m={m} recipe={r} />
          <p>Para mudar o alvo de uma execução ativa, confirme o reinício no histórico.</p>
        </>
      )}
      <AddRecipe key={m.key} m={m} />
      {current?.detection && (
        <details>
          <summary>
            Declarações · {current.detection.apps.length}{' '}
            {current.detection.apps.length === 1 ? 'aplicação' : 'aplicações'} ·{' '}
            {current.detection.stacks.length} {current.detection.stacks.length === 1 ? 'stack' : 'stacks'}
          </summary>
          {current.detection.apps.map((a, i) => (
            <p key={i}>
              {a.dir} · {a.manager ?? a.runtime} {a.version} ·{' '}
              {a.scripts.join(', ') || 'sem script reconhecido'} · {a.review ?? a.selected}
            </p>
          ))}
          {current.detection.pending.map((reason, i) => (
            <p key={'pending' + i}>{reason}</p>
          ))}
          {current.detection.stacks.map((s) => (
            <p key={s.file}>
              {s.file} · {s.services.map((x) => x.name).join(', ')}
            </p>
          ))}
        </details>
      )}
      {m.modified && current && (
        <button
          className="secondary"
          onClick={() => m.replaceDraft(current.config, current.config.recipes[0]?.id ?? '')}
        >
          Descartar rascunho
        </button>
      )}
      <div className="inline">
        {m.canImport && (
          <button className="secondary" onClick={() => inspect('import')}>
            Importar .orca
          </button>
        )}
        {draft.recipes.length > 0 && (
          <button className="action" onClick={() => inspect('diff')}>
            Comparar
          </button>
        )}
      </div>
      {review && (
        <div className="card">
          <h3>Revisão privada</h3>
          {review.source === 'import' && (
            <p>
              Origem · .orca/runtime.json. A confirmação relê o arquivo e salva somente o cadastro privado.
            </p>
          )}
          {!review.changes.length && (
            <p>Mesmos valores da configuração local. A aprovação verifica a revisão do checkout.</p>
          )}
          {review.changes.map((c) => (
            <details key={c.kind + c.id}>
              <summary>
                {{ add: 'Adicionar', remove: 'Remover', change: 'Alterar' }[c.op]} ·{' '}
                {{ recipes: 'receita', resources: 'recurso', databases: 'banco' }[c.kind]} · {c.id}
              </summary>
              {c.before !== undefined && (
                <>
                  <p>Antes</p>
                  <pre>{JSON.stringify(c.before, null, 2)}</pre>
                </>
              )}
              {c.after !== undefined && (
                <>
                  <p>Depois</p>
                  <pre>{JSON.stringify(c.after, null, 2)}</pre>
                </>
              )}
            </details>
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
            {data.managed?.recovery?.some((v) => v.runId === r.id) ? ' · revisar Compose' : ''}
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
          {data.managed?.recovery?.some((v) => v.runId === run.id) && (
            <div className="step">
              {m.recovery?.runId === run.id ? (
                <>
                  <p>
                    {m.recovery.service} · {m.recovery.context} · porta {m.recovery.port}
                  </p>
                  <p className="path">{m.recovery.container}</p>
                  <p>
                    {m.recovery.found
                      ? 'Parar e remover este container exclusivo.'
                      : 'O container já saiu. Limpar o registro local.'}{' '}
                    {m.recovery.networkFound ? 'Remover a rede se estiver vazia.' : ''} Volumes preservados.
                  </p>
                </>
              ) : (
                <p>Recurso pendente após perda do supervisor.</p>
              )}
              <button className="secondary" onClick={() => m.recover(run)}>
                {m.recovery?.runId === run.id ? 'Confirmar liberação' : 'Revisar recurso'}
              </button>
            </div>
          )}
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
            {(live(run.status) || !!run.issue) && data.managed?.online && (
              <button className="secondary danger" onClick={() => runAction(run, 'stop')}>
                {run.issue ? 'Tentar parar novamente' : 'Parar'}
              </button>
            )}
            {current?.mode === 'reviewed' && !run.issue && !m.modified && (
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
              {project ? (
                <p className="path">{project.root}</p>
              ) : (
                !busy && <p>Selecione o projeto e o checkout que deseja gerenciar.</p>
              )}
              {!possible.some((p) => p.key === key) && project && (
                <p>O filtro não inclui o checkout selecionado. Limpe a busca ou escolha outro resultado.</p>
              )}
              <fieldset
                disabled={!project || !possible.some((p) => p.key === key)}
                className="selection-controls"
              >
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
                    <button
                      disabled={!project || (id === 'tree' && !project.gitRoot)}
                      title={
                        id === 'tree' && project && !project.gitRoot
                          ? 'Selecione a raiz de um checkout Git.'
                          : title
                      }
                      key={id}
                      aria-pressed={tab === id}
                      onClick={() => changeTab(id)}
                    >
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
                          {r.dir === '.' ? 'Raiz' : r.dir} · {describe(r)}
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
                          Revise a configuração local antes de executar. Scripts de projeto usam o acesso do
                          seu usuário.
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
                {tab === 'tree' && !busy && !error && !branches.length && (
                  <p>Este checkout não tem uma branch local disponível.</p>
                )}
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
                      {plan.git
                        ? (plan.git.branch ?? 'Checkout') + ' · ' + plan.git.head.slice(0, 10)
                        : 'Pasta local'}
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
                        {s.python && (
                          <p>
                            {s.python.virtual ? '.venv' : 'Python do sistema'} · Distribuições encontradas ·{' '}
                            {s.python.checked}
                            {s.python.skipped ? ' · Declarações para revisar · ' + s.python.skipped : ''}
                          </p>
                        )}
                        <p>
                          {envNames[s.recipe.environment]} · {s.database?.id ?? 'Sem banco'} ·{' '}
                          {s.recipe.aws ?? 'Sem AWS'}
                        </p>
                        {s.database && (
                          <p>
                            {s.database.protocol} · 127.0.0.1 · porta {s.database.port} ·{' '}
                            {s.database.tunnel ? 'túnel SSH' : s.database.compose ? 'Compose' : 'local'}
                          </p>
                        )}
                        {s.profiles.map((p) => (
                          <p key={p.version}>
                            <Deadline binding={p} />
                          </p>
                        ))}
                        {s.port && (
                          <p>
                            {s.requested !== undefined && s.requested !== s.port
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
            </fieldset>
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

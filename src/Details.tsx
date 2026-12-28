import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { invoke, statusNames } from './operations.ts'
import { bridge } from './bridge.ts'
import { useState, type ReactNode } from 'react'
import type { Entry } from './rows.ts'
import { summarize } from './rows.ts'
import type { Snapshot } from '../native/model.ts'
export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="pair">
      <dt>{name}</dt>
      <dd>{children || '—'}</dd>
    </div>
  )
}
export const stamp = (time: number) => new Date(time).toLocaleTimeString('pt-BR')
export function Details({
  row,
  data,
  close,
  manage,
}: {
  row: Entry
  data: Snapshot
  close: () => void
  manage: (id: string) => void
}) {
  const { run: g, workspace: w, container: c } = row
  const item = g ?? c
  const [to, setTo] = useState('')
  const [error, setError] = useState('')
  const managed = g?.managedId ? data.managed?.runs.find((r) => r.id === g.managedId) : undefined
  async function link(action: 'link' | 'unlink') {
    try {
      await invoke({ action, target: g?.id, workspaceId: to })
      close()
      window.setTimeout(bridge.refresh, 550)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const code = item?.git ?? w?.git
  return (
    <Dialog.Root open onOpenChange={(opened) => !opened && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content aria-describedby="detail-note" className="sheet">
          <header>
            <Dialog.Title>{row.label}</Dialog.Title>
            <Dialog.Close className="icon ml-auto" aria-label="Fechar detalhes">
              <X />
            </Dialog.Close>
          </header>
          <section>
            <p id="detail-note" className="note">
              {row.meta} · {row.state}
            </p>
            <dl>
              {item && (
                <>
                  <Field name="Controle">
                    {managed
                      ? 'Gerenciado'
                      : g?.linked
                        ? 'Vinculado • somente leitura'
                        : 'Observado • somente leitura'}
                  </Field>
                  <Field name="Origem">
                    {g ? g.origin : data.docker.engine + ' · ' + data.docker.context}
                  </Field>
                  <Field name="Vínculo">
                    {item.certainty} · {item.reason}
                  </Field>
                </>
              )}
              {item?.projectId && !w && (
                <Field name="Projeto">
                  {data.workspaces.find((s) => s.local && s.projectId === item.projectId)?.project ??
                    'Sem nome confirmado'}
                </Field>
              )}
              <Field name="Workspace">
                {w ? (w.home ? 'Pasta pessoal' : w.name) : 'Sem vínculo com workspace'}
              </Field>
              <Field name="Diretório">{item ? (item.cwd ?? 'Não disponível') : w?.path}</Field>
              {code && (
                <>
                  <Field name="Checkout">{code.root}</Field>
                  <Field name="Revisão">
                    {code.branch} · {code.head.slice(0, 12)}
                  </Field>
                </>
              )}
              {!item && w && (
                <>
                  <Field name="Host">{w.hostId ?? 'Não informado'}</Field>
                  <Field name="Terminais">{w.terminals?.length ?? w.terminalCount ?? 'Indisponível'}</Field>
                  <Field name="Agentes">
                    {w.agents == null
                      ? 'Indisponível'
                      : w.agents.length +
                        ' sessões · ' +
                        w.agents.filter((a) => a.state === 'working').length +
                        ' trabalhando'}
                  </Field>
                  {w.terminals?.map((t) => (
                    <Field key={t} name={'…' + t.slice(-8)}>
                      {w.agents
                        ?.filter((a) => a.terminalId === t)
                        .map((a) => (a.kind ?? 'Agente') + ' · ' + a.state)
                        .join(', ') || 'Terminal sem agente identificado'}
                    </Field>
                  ))}
                  <Field name="Cobertura">
                    Terminais e sessões não comprovam que exista um serviço em execução.
                  </Field>
                </>
              )}
              {g && !managed && (
                <>
                  <Field name="Saúde">
                    {g.kind === 'tunnel'
                      ? 'Transporte observado. Destino e acesso não verificados.'
                      : 'Sem critério de prontidão. Uma porta aberta não comprova saúde.'}
                  </Field>
                  <Field name="Dependências">Não declaradas para esta execução externa</Field>
                  <Field name="Logs">O Doca não capturou a saída deste processo externo.</Field>
                </>
              )}
              {managed && (
                <>
                  <Field name="Estado">
                    {statusNames[managed.status]} · {managed.probe}
                  </Field>
                  <Field name="Dependências">
                    {managed.dependencies
                      .map((id) => data.managed?.runs.find((r) => r.id === id)?.recipe ?? id)
                      .join(', ') || 'Nenhuma receita'}
                  </Field>
                  <Field name="Endereço">{managed.url ?? 'Sem URL HTTP declarada'}</Field>
                  <Field name="Ciclo de vida">
                    <button className="link" onClick={() => manage(managed.id)}>
                      Gerenciar e ver logs
                    </button>
                  </Field>
                </>
              )}
              {g?.category === 'runtime' && !managed && (
                <Field name="Associação">
                  <div className="linker">
                    {g.linked ? (
                      <button className="link" onClick={() => link('unlink')}>
                        Remover vínculo
                      </button>
                    ) : (
                      <>
                        <select
                          aria-label="Workspace de destino"
                          value={to}
                          onChange={(e) => setTo(e.target.value)}
                        >
                          <option value="">Vincular a…</option>
                          {data.workspaces
                            .filter((w) => w.local && !w.home && w.exists)
                            .map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.project} · {w.name}
                              </option>
                            ))}
                        </select>
                        {to && (
                          <button className="link" onClick={() => link('link')}>
                            Confirmar vínculo visual
                          </button>
                        )}
                      </>
                    )}
                    {error && <p role="alert">{error}</p>}
                  </div>
                </Field>
              )}
              {c && (
                <>
                  <Field name="Container">
                    {c.name} · {c.id.slice(0, 12)}
                  </Field>
                  <Field name="Compose">{summarize([c.project, c.service]) || 'Sem projeto declarado'}</Field>
                  <Field name="Saúde">{c.health ?? 'Sem resultado de healthcheck'}</Field>
                  <Field name="Portas">
                    {c.bindings.length
                      ? c.bindings.map((b) => (
                          <div key={b.internal}>
                            {b.internal} ← {b.published.join(', ') || 'interna'}
                          </div>
                        ))
                      : c.ports || 'Sem publicação observada'}
                  </Field>
                  <Field name="Redes">{c.networks.join(', ')}</Field>
                  <Field name="Volumes">{c.volumes.join(', ') || 'Sem metadados de volumes nomeados'}</Field>
                  <Field name="Depende de">{c.depends.join(', ') || 'Sem informação declarada'}</Field>
                  <Field name="Logs">Saída externa não coletada</Field>
                </>
              )}
              <Field name="Coleta">{new Date(data.at).toLocaleString('pt-BR')}</Field>
            </dl>
            {g?.processes.map((p) => (
              <section key={p.pid} className="proc">
                <h3>
                  {p.name} <span>PID {p.pid}</span>
                </h3>
                <dl>
                  <Field name="Pai / grupo">
                    {p.ppid} / {p.group}
                  </Field>
                  <Field name="Inicialização">{p.started}</Field>
                  <Field name="Execução">{p.executable ?? 'Executável sem caminho visível'}</Field>
                  <Field name="Diretório">{p.cwd ?? 'Não visível'}</Field>
                  <Field name="Terminal">{p.tty === '??' ? 'Sem TTY' : p.tty}</Field>
                  <Field name="Consumo">
                    {p.cpu}% CPU · {(p.rss / 1024).toFixed(1)} MiB RSS
                  </Field>
                  <Field name="Filhos">{p.children.join(', ') || 'Nenhum observado'}</Field>
                  <Field name="TCP">{p.listeners.join(', ') || 'Nenhum listener observado'}</Field>
                </dl>
              </section>
            ))}
          </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

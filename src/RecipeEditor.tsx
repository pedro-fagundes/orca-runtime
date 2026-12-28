import { useState } from 'react'
import type { Manager } from './manager.ts'
import type { Recipe, Manager as PackageManager, Port, Probe } from '../native/schema.ts'

export function AddRecipe({ m }: { m: Manager }) {
  const [index, setIndex] = useState(0)
  const [id, setId] = useState(''),
    [name, setName] = useState('')
  const [manager, setManager] = useState<PackageManager>('npm')
  const [style, setStyle] = useState<'module' | 'file'>('file')
  const [target, setTarget] = useState('')
  const apps = m.current?.detection?.apps ?? []
  const app = apps[index]
  if (!m.draft) return null
  const duplicate = m.draft.recipes.some((r) => r.id === id)
  const ok = !!app && !!name && /^[a-z0-9][a-z0-9._-]{0,87}$/.test(id) && !duplicate
  function add() {
    if (!m.draft || !app || !ok) return
    const entry: Recipe['entry'] =
      app.runtime === 'node'
        ? { kind: 'package', script: name, manager: app.manager ?? manager }
        : style === 'module'
          ? { kind: 'module', name, ...(name === 'uvicorn' && target ? { target } : {}) }
          : { kind: 'file', path: name }
    const recipe: Recipe = {
      id,
      runtime: app.runtime,
      dir: app.dir,
      entry,
      version: app.version,
      needs: [],
      compose: [],
      health: { type: 'process' },
      environment: 'local',
    }
    m.replaceDraft({ ...m.draft, recipes: [...m.draft.recipes, recipe] }, id)
    setId('')
    setName('')
    setTarget('')
  }
  return (
    <details className="edit">
      <summary>Adicionar receita</summary>
      <div className="form-body">
        <button
          className="secondary"
          onClick={() => {
            setIndex(0)
            setName('')
            m.readDeclarations()
          }}
        >
          Ler declarações
        </button>
        {app ? (
          <>
            <label>
              Aplicação
              <select
                value={index}
                onChange={(e) => {
                  setIndex(+e.target.value)
                  setName('')
                  setTarget('')
                }}
              >
                {apps.map((a, i) => (
                  <option key={i} value={i}>
                    {a.dir} · {a.runtime} {a.version}
                  </option>
                ))}
              </select>
            </label>
            {app.review && <p>{app.review}</p>}
            <label>
              Identificador local
              <input
                value={id}
                maxLength={88}
                placeholder="Letras minúsculas, números, . _ ou -"
                onChange={(e) => setId(e.target.value.trim())}
              />
            </label>
            {duplicate && <p className="danger">Este identificador já existe.</p>}
            {app.runtime === 'node' ? (
              <>
                <label>
                  Gerenciador
                  <select
                    value={app.manager ?? manager}
                    disabled={!!app.manager}
                    onChange={(e) => setManager(e.target.value as PackageManager)}
                  >
                    {['npm', 'pnpm', 'yarn', 'bun'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Script declarado
                  <select value={name} onChange={(e) => setName(e.target.value)}>
                    <option value="">
                      {app.scripts.length ? 'Selecione um script' : 'Nenhum script reconhecido'}
                    </option>
                    {app.scripts.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Entrada Python
                  <select
                    value={style}
                    onChange={(e) => {
                      setStyle(e.target.value as typeof style)
                      setName('')
                    }}
                  >
                    <option value="file">Arquivo .py</option>
                    <option value="module">Módulo</option>
                  </select>
                </label>
                <label>
                  {style === 'file' ? 'Caminho relativo' : 'Nome do módulo'}
                  <input value={name} onChange={(e) => setName(e.target.value.trim())} />
                </label>
                {name === 'uvicorn' && style === 'module' && (
                  <label>
                    Alvo ASGI
                    <input value={target} onChange={(e) => setTarget(e.target.value.trim())} />
                  </label>
                )}
              </>
            )}
            <p>Comece em Local. Confira ambiente, portas e dependências na receita antes de autorizar.</p>
            <button className="action" disabled={!ok} onClick={add}>
              Adicionar ao rascunho
            </button>
          </>
        ) : (
          <p>
            {m.current?.detection
              ? 'Não há declarações compatíveis neste checkout. Importe uma configuração já revisada.'
              : 'Leia os arquivos do checkout para escolher uma entrada.'}
          </p>
        )}
      </div>
    </details>
  )
}

export function Routing({ m, recipe: r }: { m: Manager; recipe: Recipe }) {
  const { draft, edit } = m
  if (!draft) return null
  const changePort = (mode: string) => {
    const value = r.port?.value ?? 0
    if (!mode) edit({ port: undefined, health: { type: 'process' } })
    else
      edit({
        port: {
          mode: mode as Port['mode'],
          value,
          key: mode === 'arg' ? '--port' : mode === 'env' ? 'PORT' : undefined,
        },
        health: r.health.type === 'http' ? r.health : { type: 'tcp' },
      })
  }
  const eligible = draft.recipes.filter((d) => d.id !== r.id && d.environment === r.environment)
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]
  const declared = m.current?.detection?.apps.find((a) => a.runtime === r.runtime && a.dir === r.dir)
  return (
    <details className="edit">
      <summary>Porta, saúde e dependências</summary>
      <div className="form-body">
        {declared?.ports.length ? (
          <p>Portas nas declarações do pacote · {declared.ports.join(', ')}</p>
        ) : null}
        <label>
          Modo da porta
          <select value={r.port?.mode ?? ''} onChange={(e) => changePort(e.target.value)}>
            <option value="">Sem porta declarada</option>
            <option value="fixed">Fixa</option>
            <option value="env">Variável de ambiente</option>
            <option value="arg">Argumento --port</option>
          </select>
        </label>
        {r.port && (
          <>
            <label>
              Porta da receita
              <input
                type="number"
                min={1024}
                max={65535}
                value={r.port.value || ''}
                onChange={(e) => edit({ port: { ...r.port!, value: +e.target.value } })}
              />
            </label>
            {r.port.mode === 'env' && (
              <label>
                Nome da variável de porta
                <input
                  value={r.port.key ?? ''}
                  onChange={(e) => edit({ port: { ...r.port!, key: e.target.value.trim() } })}
                />
              </label>
            )}
            <label>
              Prontidão
              <select
                value={r.health.type === 'http' ? 'http' : 'tcp'}
                onChange={(e) =>
                  edit({
                    health: {
                      type: e.target.value as Probe['type'],
                      path: e.target.value === 'http' ? '/' : undefined,
                    },
                  })
                }
              >
                <option value="tcp">Listener do grupo</option>
                <option value="http">HTTP local 2xx</option>
              </select>
            </label>
            {r.health.type === 'http' && (
              <label>
                Caminho de saúde
                <input
                  value={r.health.path ?? ''}
                  onChange={(e) => edit({ health: { type: 'http', path: e.target.value.trim() } })}
                />
              </label>
            )}
            <p>
              Use uma porta variável apenas se o programa aceitar o parâmetro. O Doca confirma o listener do
              grupo.
            </p>
          </>
        )}
        {eligible.length > 0 && (
          <>
            <b>Receitas necessárias</b>
            {eligible.map((d) => (
              <label className="option-line" key={d.id}>
                <input
                  type="checkbox"
                  checked={r.needs.includes(d.id)}
                  onChange={() => edit({ needs: toggle(r.needs, d.id) })}
                />
                {d.id}
              </label>
            ))}
          </>
        )}
        {draft.resources.length > 0 && (
          <>
            <b>Serviços Compose</b>
            {draft.resources.map((d) => (
              <label className="option-line" key={d.id}>
                <input
                  type="checkbox"
                  checked={r.compose.includes(d.id)}
                  onChange={() => edit({ compose: toggle(r.compose, d.id) })}
                />
                {d.service} · {d.published}
              </label>
            ))}
          </>
        )}
      </div>
    </details>
  )
}

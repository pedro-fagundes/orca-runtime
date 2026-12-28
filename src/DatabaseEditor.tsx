import { useState } from 'react'
import type { Manager } from './manager.ts'
import type { Database, Recipe, Resource } from '../native/schema.ts'
import { envNames } from './operations.ts'

type Type = 'local' | 'compose' | 'ssh'
type Choice = Omit<Resource, 'id'> & { id?: string }
const same = (a: Choice, b: Choice) =>
  a.file === b.file && a.service === b.service && a.internal === b.internal && a.published === b.published
export function DatabaseEditor({ m, recipe: r }: { m: Manager; recipe: Recipe }) {
  const existing = m.draft?.databases.find((db) => db.id === r.database)
  const link = existing?.tunnel
  const remote = ['develop', 'homologation'].includes(r.environment)
  const [id, setId] = useState(existing?.id ?? '')
  const [source, setSource] = useState<Type>(link || remote ? 'ssh' : existing?.compose ? 'compose' : 'local')
  const [protocol, setProtocol] = useState<Database['protocol']>(existing?.protocol ?? 'postgres')
  const [port, setPort] = useState(existing?.port ?? 0)
  const [access, setAccess] = useState(existing?.access ?? '')
  const [host, setHost] = useState(link?.host ?? ''),
    [user, setUser] = useState(link?.user ?? '')
  const [sshPort, setSSHPort] = useState(link?.port ?? 22)
  const [target, setTarget] = useState(link?.target ?? ''),
    [targetPort, setTargetPort] = useState(link?.targetPort ?? 0)
  const [identity, setIdentity] = useState(link?.identity ?? ''),
    [known, setKnown] = useState(link?.knownHosts ?? 'known_hosts')
  const [choice, setChoice] = useState<string>(existing?.compose ?? '')
  const [saved, setSaved] = useState(false)
  const draft = m.draft
  if (!draft) return null
  const available: Choice[] = [...draft.resources]
  for (const stack of m.current?.detection?.stacks ?? []) {
    for (const service of stack.services)
      for (const spec of service.ports) {
        const pair = /^(\d+):(\d+)(?:\/tcp)?$/.exec(spec)
        if (!pair || +pair[1] < 1024 || +pair[1] > 65535 || +pair[2] < 1 || +pair[2] > 65535) continue
        const value = { file: stack.file, service: service.name, published: +pair[1], internal: +pair[2] }
        if (!available.some((a) => same(a, value))) available.push(value)
      }
  }
  const option = (a: Choice, i: number) => a.id ?? '!' + i
  const selected = available.find((v, i) => option(v, i) === choice)
  const published = source === 'compose' ? (selected?.published ?? 0) : port
  const dup = draft.databases.some((d) => d.id === id && d.id !== existing?.id)
  const onTunnel = source === 'ssh'
  const enabled =
    !dup &&
    /^[a-z0-9][a-z0-9._-]{0,79}$/.test(id) &&
    published >= 1024 &&
    published <= 65535 &&
    (!onTunnel ||
      !!(host && user && sshPort && identity && known && target && targetPort && protocol !== 'tcp')) &&
    (!remote || !!access)
  const affected = draft.recipes.filter((x) => x.id !== r.id && x.database && x.database === id)
  function save() {
    if (!enabled || !draft) return
    const db: Database = {
      id,
      port: published,
      environment: r.environment,
      protocol,
      ...(access ? { access } : {}),
    }
    const resources = [...draft.resources]
    if (onTunnel)
      db.tunnel = {
        host,
        user,
        port: sshPort,
        target,
        targetPort,
        localPort: published,
        identity,
        knownHosts: known,
      }
    if (source === 'compose' && selected) {
      if (selected.id) db.compose = selected.id
      else {
        let ref = id + '-db',
          n = 1
        while (resources.some((v) => v.id === ref)) ref = id + '-db-' + n++
        db.compose = ref
        resources.push({ ...selected, id: ref })
      }
    }
    const databases = draft.databases.some((v) => v.id === id)
      ? draft.databases.map((v) => (v.id === id ? db : v))
      : [...draft.databases, db]
    m.replaceDraft({
      ...draft,
      databases,
      resources,
      recipes: draft.recipes.map((v) => (v.id === r.id ? { ...v, database: id } : v)),
    })
    setSaved(true)
  }
  return (
    <>
      {existing && (
        <p>
          Banco · {existing.tunnel ? 'SSH' : existing.compose ? 'Compose' : 'Loopback'} · porta{' '}
          {existing.port} · {existing.access ? 'perfil ' + existing.access : 'sem perfil'}
        </p>
      )}
      <details className="edit" onChange={() => setSaved(false)}>
        <summary>{existing ? 'Editar ou adicionar banco' : 'Adicionar banco'}</summary>
        <div className="form-body">
          <p>{envNames[r.environment]} · Use um novo identificador para preservar outro destino.</p>
          <label>
            Identificador do banco
            <input maxLength={80} value={id} onChange={(e) => setId(e.target.value.trim())} />
          </label>
          {dup && <p className="danger">Identificador já usado. Selecione o banco na receita.</p>}
          <label>
            Conexão
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value as Type)
                if (e.target.value === 'ssh' && protocol === 'tcp') setProtocol('postgres')
              }}
            >
              {!remote && <option value="local">Local · loopback</option>}
              {!remote && <option value="compose">Docker Compose local</option>}
              <option value="ssh">Túnel SSH próprio</option>
            </select>
          </label>
          <label>
            Protocolo
            <select value={protocol} onChange={(e) => setProtocol(e.target.value as Database['protocol'])}>
              <option value="postgres">PostgreSQL</option>
              <option value="redis">Redis</option>
              {!onTunnel && <option value="tcp">Somente TCP local</option>}
            </select>
          </label>
          {source === 'compose' ? (
            <>
              <label>
                Serviço e porta publicada
                <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Selecione um mapeamento TCP</option>
                  {available.map((c, i) => (
                    <option key={option(c, i)} value={option(c, i)}>
                      {c.service} · {c.published} → {c.internal} · {c.file}
                    </option>
                  ))}
                </select>
              </label>
              <button className="secondary" onClick={m.readDeclarations}>
                Ler stacks do checkout
              </button>
              <p>
                O Doca usa a imagem local e respeita os consumidores ativos. Consulte as restrições na
                documentação.
              </p>
            </>
          ) : (
            <label>
              Porta local do banco
              <input
                value={port || ''}
                type="number"
                min={1024}
                max={65535}
                onChange={(e) => setPort(+e.target.value)}
              />
            </label>
          )}
          {onTunnel && (
            <>
              <label>
                Servidor SSH
                <input value={host} onChange={(e) => setHost(e.target.value.trim())} />
              </label>
              <label>
                Porta SSH
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={sshPort || ''}
                  onChange={(e) => setSSHPort(+e.target.value)}
                />
              </label>
              <label>
                Usuário SSH
                <input autoComplete="off" value={user} onChange={(e) => setUser(e.target.value.trim())} />
              </label>
              <label>
                Host de destino
                <input value={target} onChange={(e) => setTarget(e.target.value.trim())} />
              </label>
              <label>
                Porta do destino
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={targetPort || ''}
                  onChange={(e) => setTargetPort(+e.target.value)}
                />
              </label>
              <p>
                Informe apenas os nomes dos arquivos existentes em ~/.ssh. Nunca cole uma chave neste
                formulário.
              </p>
              <label>
                Arquivo de identidade
                <input value={identity} onChange={(e) => setIdentity(e.target.value.trim())} />
              </label>
              <label>
                Arquivo de hosts conhecidos
                <input value={known} onChange={(e) => setKnown(e.target.value.trim())} />
              </label>
            </>
          )}
          <label>
            Perfil de banco {remote ? 'obrigatório' : 'opcional'}
            <input
              value={access}
              maxLength={88}
              placeholder="Somente o identificador"
              onChange={(e) => setAccess(e.target.value.trim())}
            />
          </label>
          <p>
            Os valores do perfil são gerenciados em Acessos após a revisão. A referência AWS geral é
            independente.
          </p>
          {affected.length > 0 && (
            <aside>
              Este destino também atende {affected.map((x) => x.id).join(', ')}. A mudança vale nas próximas
              partidas.
            </aside>
          )}
          <button className="secondary" disabled={!enabled || saved} onClick={save}>
            {saved ? 'Banco no rascunho' : 'Vincular ao rascunho'}
          </button>
        </div>
      </details>
    </>
  )
}

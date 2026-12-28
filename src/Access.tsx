import { useEffect, useRef, useState } from 'react'
import { LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import type { AccessRequest, AccessInfo, AccessResult } from '../native/vault.ts'
import type { Metadata, Policy } from '../native/access.ts'
import { impact, live, type Binding, type Run } from '../native/control.ts'
import type { Snapshot } from '../native/model.ts'
import { accessRequest, envNames } from './operations.ts'
import type { Manager } from './manager.ts'

const date = (ms: number) => new Date(ms).toLocaleString('pt-BR')
const scope = (type: string) => (type === 'database' ? 'Banco' : 'AWS')
const labels = {
  local: 'limite local',
  unknown: 'prazo desconhecido',
  provider: 'prazo do provedor',
  permanent: 'sem vencimento declarado',
}
type Dispatch = (input: Omit<AccessRequest, 'id' | 'key'>) => Promise<boolean>
export function Deadline({ binding: b }: { binding: Binding }) {
  return (
    <>
      {scope(b.scope)} · {b.profile} · v{b.version.slice(0, 8)} · {labels[b.deadline ?? 'unknown']}
      {b.until ? ' · ' + date(b.until) : ''}
    </>
  )
}
function Dependencies({ runs, version }: { runs: Run[]; version: string }) {
  const rows = impact(runs, version)
  return rows.length ? (
    <div className="impact">
      <strong>Ao vencer, encerrar</strong>
      {rows.map((r) => (
        <p key={r.id}>
          {r.recipe} · {r.direct ? 'direto' : 'transitivo'} · {r.id.slice(0, 8)}
        </p>
      ))}
    </div>
  ) : (
    <p>Nenhuma execução ativa desta versão.</p>
  )
}
function Import({ item, dispatch, close }: { item: AccessInfo; dispatch: Dispatch; close: () => void }) {
  const { slot, metadata: m } = item
  const [format, setFormat] = useState<Metadata['format']>(
    m?.format ?? (slot.scope === 'aws' ? 'aws' : 'password'),
  )
  const [source, setSource] = useState('paste')
  const [mode, setMode] = useState<Policy['mode']>('unknown')
  const [when, setWhen] = useState('')
  const [account, setAccount] = useState(m?.expected?.account ?? '')
  const [role, setRole] = useState(m?.expected?.role ?? '')
  const [region, setRegion] = useState(m?.expected?.region ?? '')
  const [profile, setProfile] = useState('')
  const block = useRef<HTMLTextAreaElement>(null)
  const aws = format === 'aws',
    sso = aws && source === 'sso'
  useEffect(() => {
    const clear = () => {
      if (block.current) block.current.value = ''
    }
    const hide = () => {
      if (document.hidden) clear()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', clear)
    return () => {
      clear()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', clear)
    }
  }, [])
  const save = async () => {
    const input: Omit<AccessRequest, 'id' | 'key'> = {
      action: 'save',
      slot,
      expectedVersion: m?.version ?? 'absent',
      format,
      policy: sso ? { mode: 'unknown' } : mode === 'local' ? { mode, until: +new Date(when) } : { mode },
    }
    if (aws) {
      input.verifyAWS = true
      input.expected = { account, role, region }
    }
    if (sso) input.ssoProfile = profile
    else if (block.current) {
      input.block = block.current.value
      block.current.value = ''
    }
    try {
      if (await dispatch(input)) close()
    } finally {
      delete input.block
    }
  }
  return (
    <div className="step">
      {slot.scope === 'database' && (
        <label>
          Tipo de acesso
          <select
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as Metadata['format'])
              setMode('unknown')
              setSource('paste')
            }}
          >
            <option value="password">Usuário e senha</option>
            <option value="aws">AWS restrita ao banco</option>
          </select>
        </label>
      )}
      {aws && (
        <>
          <label>
            Origem
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="paste">Bloco de exportação</option>
              <option value="sso">Sessão SSO da AWS CLI</option>
            </select>
          </label>
          {sso && (
            <label>
              Perfil SSO já autenticado
              <input autoComplete="off" value={profile} onChange={(e) => setProfile(e.target.value.trim())} />
            </label>
          )}
          <label>
            Conta esperada
            <input
              autoComplete="off"
              inputMode="numeric"
              maxLength={12}
              value={account}
              onChange={(e) => setAccount(e.target.value.trim())}
            />
          </label>
          <label>
            Nome exato da função ou usuário IAM
            <input value={role} autoComplete="off" onChange={(e) => setRole(e.target.value.trim())} />
          </label>
          <label>
            Região da AWS
            <input value={region} autoComplete="off" onChange={(e) => setRegion(e.target.value.trim())} />
          </label>
          {slot.scope === 'database' && (
            <p>A aplicação precisa ler DB_AWS_*. O perfil geral permanece separado.</p>
          )}
        </>
      )}
      {!sso && (
        <>
          <label>
            Colar exportações
            <textarea
              key={format}
              className="secret-entry"
              ref={block}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={13000}
              rows={3}
            />
          </label>
          <p className="path">
            {aws
              ? 'AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY e AWS_SESSION_TOKEN quando temporário.'
              : 'DB_USER e DB_PASSWORD.'}
          </p>
          <p>Uma variável por linha. O conteúdo fica oculto e é apagado do campo ao enviar.</p>
          <label>
            Validade
            <select value={mode} onChange={(e) => setMode(e.target.value as Policy['mode'])}>
              <option value="unknown">Desconhecida · bloquear uso</option>
              <option value="local">Adotar limite local</option>
              <option value="permanent">Confirmo que não expira</option>
            </select>
          </label>
          {mode === 'local' && (
            <label>
              Encerrar em horário local
              <input type="datetime-local" step="1" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
          )}
        </>
      )}
      {aws && (
        <p>
          Esta ação {sso ? 'usa o perfil SSO indicado e ' : ''}consulta a identidade na AWS.{' '}
          {sso ? 'O prazo vem da sessão.' : 'Um prazo colado só limita a data local.'}
        </p>
      )}
      <p>
        A autorização vale para as receitas revisadas deste checkout que usam o perfil, inclusive por agentes
        locais. Renovar mantém o prazo das execuções anteriores.
      </p>
      <div className="inline actions">
        <button className="secondary" onClick={close}>
          Cancelar
        </button>
        <button
          className="action"
          onClick={save}
          disabled={
            (aws && (!role || !region || account.length !== 12)) ||
            (sso && !profile) ||
            (!sso && mode === 'local' && !when)
          }
        >
          {aws ? 'Verificar na AWS e salvar' : 'Salvar no cofre'}
        </button>
      </div>
    </div>
  )
}
function Profile({
  item,
  now,
  dispatch,
  runs,
  secure,
}: {
  item: AccessInfo
  now: number
  dispatch: Dispatch
  runs: Run[]
  secure: boolean
}) {
  const { slot, metadata: m } = item
  const [edit, setEdit] = useState(false),
    [confirm, setConfirm] = useState(false)
  const expired = !!m?.until && m.until <= now
  const active = !!item.activeUntil && item.activeUntil > now
  const ready = secure && !item.changed && !expired && m?.deadline !== 'unknown'
  const prior = new Map<string, Binding>()
  for (const r of runs)
    if (live(r.status) && r.environment === slot.environment)
      for (const p of r.profiles)
        if (p.profile === slot.profile && p.scope === slot.scope && p.version !== m?.version)
          prior.set(p.version, p)
  return (
    <section className="card">
      <strong>
        {scope(slot.scope)} · {slot.profile}
      </strong>
      <p>
        {envNames[slot.environment]} · {m ? 'versão ' + m.version.slice(0, 8) : 'sem versão'}
      </p>
      {m && (
        <>
          <p>
            {labels[m.deadline]}
            {m.until ? ' · ' + date(m.until) : ''}
          </p>
          {m.expected && (
            <p>
              Conta ••••{m.expected.account.slice(-4)} · {m.expected.role} · {m.expected.region}
            </p>
          )}
          <p className={ready && active ? 'positive' : 'danger'}>
            {item.changed
              ? 'Receita alterada. Autorize uma nova versão.'
              : expired
                ? 'Expirou. Renove antes de retomar.'
                : m.deadline === 'unknown'
                  ? 'Início bloqueado. Adote um prazo válido.'
                  : active
                    ? 'Novas partidas até ' + date(item.activeUntil!)
                    : 'Ative para iniciar.'}
          </p>
          <Dependencies runs={runs} version={m.version} />
        </>
      )}
      {[...prior.values()].map((b) => (
        <div key={b.version} className="step">
          <p>
            Anterior · <Deadline binding={b} />
          </p>
          <Dependencies runs={runs} version={b.version} />
        </div>
      ))}
      {edit ? (
        <Import item={item} dispatch={dispatch} close={() => setEdit(false)} />
      ) : confirm && m ? (
        <>
          <aside>Revogar esta versão encerra os dependentes indicados e remove o valor do cofre.</aside>
          <div className="inline actions">
            <button className="secondary" onClick={() => setConfirm(false)}>
              Cancelar
            </button>
            <button
              className="secondary danger"
              onClick={async () => {
                if (await dispatch({ slot, action: 'remove', expectedVersion: m.version })) setConfirm(false)
              }}
            >
              Confirmar revogação
            </button>
          </div>
        </>
      ) : (
        <div className="inline actions">
          {m && ready && !active && (
            <button
              className="action"
              onClick={() =>
                dispatch({
                  action: 'unlock',
                  slot,
                  expectedVersion: m.version,
                  verifyAWS: m.format === 'aws',
                })
              }
            >
              {m.format === 'aws' ? 'Verificar na AWS e ativar' : 'Ativar'}
            </button>
          )}
          {secure && (
            <button className="secondary" onClick={() => setEdit(true)}>
              {m ? 'Renovar' : 'Importar'}
            </button>
          )}
          {secure && m && (
            <button className="secondary danger" onClick={() => setConfirm(true)}>
              Revogar
            </button>
          )}
        </div>
      )}
    </section>
  )
}
export function Access({ m, data }: { m: Manager; data: Snapshot }) {
  const [result, setResult] = useState<AccessResult>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const last = useRef<AbortController | undefined>(undefined)
  const dispatch: Dispatch = async (input) => {
    last.current?.abort()
    const c = (last.current = new AbortController())
    setBusy(true)
    setError('')
    try {
      const v = await accessRequest({ ...input, key: m.key }, c.signal)
      if (c.signal.aborted) return false
      setResult(v)
      setNow(Date.now())
      return true
    } catch (e) {
      if (!c.signal.aborted) setError((e as Error).message)
      return false
    } finally {
      if (!c.signal.aborted) setBusy(false)
    }
  }
  const reviewed = m.current?.mode === 'reviewed' && !m.modified
  useEffect(() => {
    if (reviewed) void dispatch({ action: 'list' })
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      clearInterval(timer)
      last.current?.abort()
    }
  }, [m.key, reviewed])
  if (!reviewed)
    return (
      <>
        <p>Confirme as receitas, o banco e as referências de perfil antes de importar acessos.</p>
        <button className="secondary" onClick={() => m.changeTab('config')}>
          Revisar receitas
        </button>
      </>
    )
  return (
    <>
      <div className="inline access-heading">
        <strong>{result?.protected ? <ShieldCheck /> : <LockKeyhole />} Acessos do checkout</strong>
        <button
          className="icon"
          disabled={busy}
          aria-label="Atualizar acessos"
          onClick={() => dispatch({ action: 'list' })}
        >
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
      </div>
      {result && !result.protected && (
        <aside>
          O sistema não confirmou a proteção do cofre. Desbloqueie o cofre e revise o acesso do plugin.
        </aside>
      )}
      {error ? <aside role="alert">{error}</aside> : result?.notice && <p role="status">{result.notice}</p>}
      {result && !result.profiles.length && (
        <p>Nenhum perfil associado. Escolha uma receita e configure uma referência AWS ou de banco.</p>
      )}
      <fieldset disabled={busy} className="profiles">
        {result?.profiles.map((item) => (
          <Profile
            key={[item.slot.environment, item.slot.scope, item.slot.profile, item.metadata?.version].join(
              '/',
            )}
            item={item}
            now={now}
            dispatch={dispatch}
            runs={m.runs}
            secure={result.protected}
          />
        ))}
      </fieldset>
      <p>
        Supervisor {data.managed?.online ? 'ativo · PID ' + data.managed.supervisor : 'sem sessão ativa'}.
        Após repouso ou falha, confira o estado antes de retomar. Nenhum reinício automático.
      </p>
    </>
  )
}

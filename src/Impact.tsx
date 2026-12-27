import { Cable, Clock3, KeyRound, ShieldCheck, ChevronRight } from 'lucide-react'
import { type Controls, RuntimeIcon } from './shared'
import { Modal, Status, Badge } from './ui'
import { alive, clock, type Run } from './model'
import { blocked } from './bridge'
import { priority, affectedBy } from './leases'

export function Impact({ r, c, close }: { r: Run; c: Controls; close: () => void }) {
  const s = c.s
  const lease = priority(s, r)
  if (!lease) return null
  const p = s.profiles.find((p) => p.id === lease.profile)!
  const older = p.version !== lease.profileVersion
  const local = lease.localDeadline != null && lease.localDeadline === lease.deadline
  const expired = lease.deadline != null && lease.deadline <= s.now
  const affected = affectedBy(s, lease)
  if (!affected.includes(r)) affected.push(r)
  const independent = s.runs.filter((o) => alive(o) && o.managed && !affected.includes(o))
  const preserved = s.containers.filter(
    (box) => box.shared && box.running && independent.some((o) => o.container === box.id),
  )
  const transports = s.tunnels.filter((t) => affected.some((o) => o.tunnel === t.id))

  const ready = !blocked(p, s.now, s.strict)
  return (
    <Modal
      title="Impacto do vencimento"
      width={550}
      onClose={close}
      footer={
        <>
          <button className="btn ghost" onClick={close}>
            Fechar
          </button>
          {older && ready ? (
            <button
              className="btn primary"
              onClick={() => {
                close()
                c.openRun(r.id, 'Dependências')
              }}
            >
              Ver execução
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() => {
                close()
                c.renew(p.id)
              }}
            >
              <KeyRound />
              Atualizar credencial
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="row flex-wrap">
          <KeyRound />
          <strong>{p.name}</strong>
          {lease.database && <Badge tone="blue">Banco</Badge>}
          <Badge tone="purple">v{lease.profileVersion}</Badge>
          {older && <Badge tone="blue">v{p.version} disponível</Badge>}
        </div>
        <p className="muted">
          {p.account} · {p.role}
        </p>
        <div className={'notice ' + (expired ? 'error' : 'warn')}>
          <Clock3 />
          {lease.deadline
            ? (local ? 'Prazo local' : 'Prazo da sessão') +
              ' · ' +
              clock(lease.deadline) +
              ' BRT · ' +
              (expired ? 'Vencido' : 'Parada automática ao vencer')
            : 'Sem prazo de uso declarado'}
        </div>
        <section>
          <h3>Execuções afetadas</h3>
          {affected.map((a) => (
            <button
              className="impact-row"
              key={a.id}
              onClick={() => {
                close()
                c.openRun(a.id, 'Dependências')
              }}
            >
              <RuntimeIcon r={a} />
              <span>
                {a.name} {a.port ? ' · :' + a.port : ''}
                <small>
                  {s.worktrees.find((w) => w.id === a.worktree)?.branch} · {a.env}
                  {lease.database && a.databaseProfile !== p.id ? ' · via API' : ''}
                </small>
              </span>
              <Status state={a.state} />
              <ChevronRight />
            </button>
          ))}
        </section>
        {transports.map((t) => (
          <div className="row flex-wrap" key={t.id}>
            <Cable />
            <strong>
              {t.type} · :{t.port}
            </strong>
            <span className="muted">
              {!t.connected
                ? 'Desconectado'
                : independent.some((o) => o.tunnel === t.id)
                  ? 'Em uso por outra execução'
                  : 'Encerra com a sessão'}
            </span>
          </div>
        ))}
        {independent.length > 0 && (
          <div className="impact-safe">
            <div className="row">
              <ShieldCheck />
              Continuam ativos
            </div>
            <p>
              {[
                ...independent.map((o) => o.name + (o.port ? ' · :' + o.port : '')),
                ...preserved.map((b) => b.name),
              ].join('  /  ')}
            </p>
          </div>
        )}
        <p className="muted">
          {older
            ? 'A nova versão só se aplica aos próximos inícios.'
            : 'A renovação não substitui a credencial dos processos atuais.'}{' '}
          Depois da parada, retome cada execução manualmente.
        </p>
      </div>
    </Modal>
  )
}

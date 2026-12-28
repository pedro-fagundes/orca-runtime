import type { AccessRequest, AccessResult } from '../native/vault.ts'
import type { PanelOperation } from '../native/panel.ts'
import { issue } from './bridge.ts'
import { wire } from '../native/wire.ts'
export type Operation = Omit<PanelOperation, 'id'>
type Contract = {
  plugin: {
    request(
      key: 'doca.operation' | 'doca.access',
      input: PanelOperation | AccessRequest,
      opts: { signal: AbortSignal; timeoutMs: number },
    ): Promise<unknown>
  }
}
export const invoke = <T>(operation: Operation, signal?: AbortSignal) =>
  request<T>('doca.operation', operation, signal)
export const accessRequest = (operation: Omit<AccessRequest, 'id'>, signal: AbortSignal) =>
  request<AccessResult>('doca.access', operation, signal)
async function request<T>(
  channel: 'doca.operation' | 'doca.access',
  operation: Operation | Omit<AccessRequest, 'id'>,
  signal?: AbortSignal,
): Promise<T> {
  const orca = (globalThis as unknown as { orca?: Contract }).orca
  if (!orca) throw new Error('Abra o painel no Orca.')
  const id = crypto.randomUUID()
  if (signal?.aborted) throw new Error('Operação cancelada.')
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const answer = (await orca.plugin
      .request(channel, wire({ id, ...operation }), { signal: ctrl.signal, timeoutMs: 65000 })
      .catch((e) => {
        const v = issue(e)
        throw new Error(v.title + '. ' + v.detail)
      })) as { id: string; ok: boolean; result: T; error?: { message: string; action: string } }
    if (signal?.aborted) throw new Error('Operação cancelada.')
    if (answer?.id !== id) throw new Error('Resposta não corresponde à operação.')
    if (!answer.ok)
      throw new Error(
        [answer.error?.message, answer.error?.action].filter(Boolean).join(' ') || 'Operação indisponível.',
      )
    return answer.result
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}
export const statusNames = {
  ready: 'Pronto',
  starting: 'Iniciando',
  stopping: 'Parando',
  stopped: 'Parado',
  failed: 'Falha',
  expired: 'Vencido',
  revoked: 'Revogado',
  interrupted: 'Interrompido',
  unhealthy: 'Sem saúde',
}
export const envNames = {
  local: 'Local',
  test: 'Teste',
  develop: 'Develop remoto',
  homologation: 'Homologação',
}

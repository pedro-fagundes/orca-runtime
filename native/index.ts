import { interactive, panelOperation } from './panel.ts'
import { Inventory, type WorkspaceSource } from './inventory.ts'
import { wire } from './wire.ts'
import { validRequest, type Reply } from './model.ts'
import { Vault, type Secrets } from './vault.ts'
type Disposable = { dispose(): void }
export type Caller = {
  signal: AbortSignal
  panel: { id: string; surface: 'panel' | 'editor'; contributionId: string }
}
export type WorkerHost = {
  api: { major: number; minor: number }
  grantedCapabilities: readonly string[]
  secrets: Secrets
  host: {
    call(method: 'secrets.protection'): Promise<{ status: 'os-keyring' | 'unavailable' }>
    call(
      method: 'workspace.list',
      input: { includeStatus: boolean },
    ): ReturnType<WorkspaceSource['workspaces']>
    call(method: 'project.list'): ReturnType<WorkspaceSource['projects']>
    call(
      method: 'agents.list',
      input: { workspaceId: string },
    ): ReturnType<NonNullable<WorkspaceSource['agents']>>
    call(method: 'terminal.list', input: { workspaceId: string }): ReturnType<WorkspaceSource['terminals']>
  }
  panels: {
    handle(name: string, fn: (input: unknown, context: Caller) => unknown): Disposable
    post(name: string, value: { epoch: string; revision: number }): void
  }
}
let shutdown: (() => void) | undefined
function refusal(code: string, reason: string): never {
  throw Object.assign(new Error(reason), { code })
}

export default function activate(orca: WorkerHost) {
  deactivate()
  const source: WorkspaceSource = {
    workspaces: () => orca.host.call('workspace.list', { includeStatus: true }),
    projects: () => orca.host.call('project.list'),
    terminals: (workspaceId) => orca.host.call('terminal.list', { workspaceId }),
    agents:
      orca.api.major === 1 && orca.api.minor >= 10
        ? (workspaceId) => orca.host.call('agents.list', { workspaceId })
        : undefined,
  }
  const inventory = new Inventory(
    (signal) => interactive(source, signal),
    (revision) => {
      orca.panels.post('inventory.changed', { epoch: inventory.epoch, revision })
    },
  )
  const request = orca.panels.handle('inventory.read', async (input, ctx): Promise<Reply> => {
    if (!validRequest(input)) refusal('invalid_params', 'Revise a operação.')
    if (!['workspace:read', 'agent:read'].every((c) => orca.grantedCapabilities.includes(c)))
      refusal('capability_denied', 'Revise o acesso do Doca.')
    if (orca.api.major !== 1 || orca.api.minor < 7) refusal('unavailable', 'Atualize o Orca.')
    try {
      const result = await inventory.get(input.refresh, ctx.signal)
      return {
        op: input.op,
        data: input.epoch === result.epoch && input.revision === result.revision ? null : wire(result),
      }
    } catch (e) {
      if (ctx.signal.aborted) refusal('cancelled', 'Leitura cancelada.')
      if (
        ['not_permitted', 'capability_denied', 'consent_required'].includes(
          (e as { code?: string })?.code ?? '',
        )
      )
        refusal('capability_denied', 'Revise o acesso.')
      refusal('action_failed', 'Coleta local interrompida. Atualize para tentar novamente.')
    }
  })
  const manage = orca.panels.handle('doca.operation', async (input, ctx) => {
    if (!['workspace:read', 'agent:read'].every((c) => orca.grantedCapabilities.includes(c)))
      refusal('capability_denied', 'Revise o acesso do Doca.')
    return wire(await panelOperation(inventory, input, ctx.signal))
  })
  const vault = new Vault({ secrets: orca.secrets, protection: () => orca.host.call('secrets.protection') })
  const access = orca.panels.handle('doca.access', async (input, ctx) => {
    if (
      !['workspace:read', 'secrets:own'].every((c) => orca.grantedCapabilities.includes(c)) ||
      !orca.secrets
    )
      refusal('capability_denied', 'Revise a permissão do cofre.')
    return wire(await vault.dispatch(input, ctx.signal))
  })
  shutdown = () => {
    access.dispose()
    manage.dispose()
    request.dispose()
    inventory.stop()
  }
}
export function deactivate() {
  shutdown?.()
  shutdown = undefined
}

import { createStore } from 'zustand/vanilla'
import {
  assertSnapshot,
  version,
  type Request,
  type Reply,
  type Snapshot,
  type Scope,
  type Workspace,
} from '../native/model.ts'
type Context = { workspaceId?: string; terminals: { id: string }[] } | null
type Disposable = { dispose(): void }
export type Frame = {
  host: { call(method: 'workspace.readContext'): Promise<Context> }
  on(event: 'workspace.changed', fn: (e: { context: Context }) => void): Disposable
  plugin: {
    request(
      name: 'inventory.read',
      input: Request,
      options: { signal: AbortSignal; timeoutMs: number },
    ): Promise<unknown>
    on(name: 'inventory.changed', fn: (event: unknown) => void): Disposable
  }
}
export function currentWorkspace(data: Snapshot | undefined, context: Context) {
  if (!data || !context) return
  if (context.workspaceId !== undefined) {
    const exact = data.workspaces.filter((w) => w.id === context.workspaceId)
    // A stale explicit ID must never redirect an action to another checkout.
    return exact.length === 1 ? exact[0] : undefined
  }
  // Older contexts may omit the workspace ID. Only unique terminal IDs can locate it.
  if (!context.terminals.length) return
  let match: Workspace | undefined
  for (const terminal of context.terminals) {
    if (!terminal.id) return
    const candidates = data.workspaces.filter((w) => w.terminals?.includes(terminal.id))
    if (candidates.length !== 1 || (match && match !== candidates[0])) return
    match = candidates[0]
  }
  return match?.local ? match : undefined
}
export type Issue = { title: string; detail: string; access?: boolean; mismatch?: string }
export function issue(error: unknown): Issue {
  const code = (error as { code?: string })?.code
  switch (code) {
    case 'not_permitted':
    case 'capability_denied':
    case 'consent_required':
      return {
        title: 'Acesso pendente',
        detail: 'Revise o acesso do Doca em Ajustes → Plugins e tente novamente.',
        access: true,
      }
    case 'unavailable':
    case 'unknown_method':
    case 'no_worker':
      return {
        title: 'Worker indisponível',
        detail: 'Abra o painel no Orca e confira a versão do Doca e as permissões.',
      }
    case 'incompatible':
    case 'too_large':
      return {
        title: 'Inventário incompatível',
        detail: 'Confira a versão do worker ou o limite de 1 MiB e recarregue.',
      }
    case 'timeout':
      return { title: 'Tempo esgotado', detail: 'A coleta não respondeu. Verifique o host e atualize.' }
    default:
      return { title: 'Falha na coleta', detail: 'Confira o estado do plugin no Orca e tente novamente.' }
  }
}
export type State = {
  data?: Snapshot
  context: Context
  contextIssue?: Issue
  error?: Issue
  loading: boolean
  scope: Scope
  auto: boolean
}
export function createBridge(frame: Frame | undefined) {
  const store = createStore<State>(() => ({ context: null, loading: false, scope: 'workspace', auto: true }))
  const set = store.setState
  let requestId = 0,
    contextId = 0,
    active: AbortController | undefined
  function cancel() {
    requestId++
    active?.abort()
    active = undefined
    set({ loading: false })
  }
  async function update(refresh = false) {
    if (!frame?.plugin?.request) {
      set({ error: issue({ code: 'no_worker' }) })
      return
    }
    if (store.getState().contextIssue?.access || (active && !refresh)) return
    cancel()
    const id = ++requestId
    const ctrl = (active = new AbortController())
    set({ loading: true })
    const old = store.getState().data
    try {
      const op = crypto.randomUUID()
      const result = (await frame.plugin.request(
        'inventory.read',
        { op, refresh, ...(old ? { revision: old.revision, epoch: old.epoch } : {}) },
        { signal: ctrl.signal, timeoutMs: 16000 },
      )) as Reply
      if (id !== requestId || ctrl.signal.aborted) return
      if (result?.op !== op || (!old && !result?.data)) throw { code: 'incompatible' }
      if (result.data !== null) {
        const received = result.data?.version
        if (
          received !== version &&
          typeof received === 'string' &&
          /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-dev\.\d{1,8})?$/.test(received)
        ) {
          set({
            data: undefined,
            error: {
              title: 'Versões diferentes',
              detail:
                'Painel v' +
                version +
                ' e worker v' +
                received +
                '. Confira se há duas cópias do Doca em Plugins e reabra o painel.',
              mismatch: received,
            },
          })
          return
        }
        assertSnapshot(result.data)
        if (old?.epoch === result.data.epoch && old.revision >= result.data.revision) return
        set({ data: result.data, error: undefined })
      } else set({ error: undefined })
    } catch (e) {
      if (id === requestId && !ctrl.signal.aborted) {
        const error = issue(e)
        set({
          error,
          ...(error.access || (e as { code?: string })?.code === 'incompatible' ? { data: undefined } : {}),
        })
      }
    } finally {
      if (id === requestId) {
        active = undefined
        set({ loading: false })
      }
    }
  }
  function applyContext(context: Context) {
    contextId++
    const recovering = store.getState().contextIssue?.access
    set({
      context: context
        ? { workspaceId: context.workspaceId, terminals: context.terminals.map((t) => ({ id: t.id })) }
        : null,
      contextIssue: undefined,
    })
    if (recovering) void update(true)
  }
  async function readContext() {
    if (!frame?.host?.call) return
    const id = ++contextId
    try {
      const ctx = await frame.host.call('workspace.readContext')
      if (contextId === id) applyContext(ctx)
    } catch (e) {
      if (contextId !== id) return
      const contextIssue = issue(e)
      if (contextIssue.access) {
        // The host can deny the window before an earlier worker request resolves.
        cancel()
        set({ context: null, contextIssue, error: undefined, data: undefined })
      } else set({ context: null, contextIssue })
    }
  }
  function start() {
    const subs: Disposable[] = []
    if (frame) {
      try {
        subs.push(
          frame.on('workspace.changed', (e) => {
            applyContext(e.context)
            if (store.getState().auto) void update()
          }),
        )
        subs.push(
          frame.plugin.on('inventory.changed', (value) => {
            const v = value as { epoch: string; revision: number }
            const { data, auto } = store.getState()
            if (!document.hidden && auto && data && (v.epoch !== data.epoch || v.revision > data.revision))
              void update()
          }),
        )
      } catch (e) {
        set({ contextIssue: issue(e) })
      }
    }
    void readContext()
    void update()
    const tick = () => {
      if (!document.hidden && store.getState().auto) {
        void readContext()
        void update()
      }
    }
    const timer = setInterval(tick, 10000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      cancel()
      contextId++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      subs.forEach((s) => s.dispose())
    }
  }
  return {
    store,
    start,
    update,
    readContext,
    cancel,
    refresh: () => {
      void readContext()
      void update(true)
    },
  }
}
export const bridge = createBridge((globalThis as unknown as { orca?: Frame }).orca)
export const contextLabel = (w?: Workspace) =>
  w?.home ? 'Pasta pessoal' : w?.project || w?.name || 'Sem contexto'

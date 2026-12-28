import { statusNames } from './operations.ts'
import type { Container, Observed, Snapshot, Scope, Workspace } from '../native/model.ts'
import { visible } from '../native/model.ts'
export type Page = 'runtime' | 'ports' | 'docker' | 'tool' | 'workspace'
export type Entry = {
  id: string
  label: string
  meta: string
  state: string
  extra: string
  tone: 'warn' | 'ok' | 'quiet' | 'bad'
  search: string
  workspace?: Workspace
  run?: Observed
  container?: Container
}
export const summarize = (all: string[]) => [...new Set(all.filter(Boolean))].join(' · ')
export const portNumber = (addr: string) => addr.split(':').at(-1)!
export const groupPorts = (r: Observed) => r.processes.flatMap((p) => p.listeners.map(portNumber))
export const kindNames = {
  node: 'Node',
  python: 'Python',
  aux: 'Auxiliar',
  tunnel: 'Transporte',
  other: 'Sistema',
}
export function rows(data: Snapshot, scope: Scope, context: Workspace | undefined, page: Page) {
  const entries: Entry[] = []
  const spaces = new Map(data.workspaces.map((w) => [w.id, w]))
  if (page === 'workspace') {
    for (const w of data.workspaces) {
      if (
        scope === 'unlinked' ||
        (scope === 'workspace' && context?.id !== w.id) ||
        (scope === 'project' &&
          (!context || (!context.projectId ? w.id !== context.id : w.projectId !== context.projectId)))
      )
        continue
      const state = !w.local
        ? 'Outro host'
        : !w.exists
          ? 'Inacessível'
          : w.home
            ? 'Pessoal'
            : w.git
              ? 'Git'
              : 'Pasta'
      const tabs = w.terminals?.length ?? w.terminalCount
      entries.push({
        id: 'space-' + w.id,
        label: w.home ? '~' : w.name,
        meta: summarize([w.project, w.git?.branch ?? w.branch ?? '']),
        extra: tabs == null ? '—' : tabs + ' term.',
        state,
        tone: w.local && !w.exists ? 'warn' : 'quiet',
        workspace: w,
        search: w.path,
      })
    }
    return entries
  }
  for (const g of data.groups) {
    if (!visible(g, scope, context)) continue
    const p = g.processes[0]
    const w = spaces.get(g.workspaceId ?? '')
    const ports = groupPorts(g)
    if (page === 'ports' && !ports.length) continue
    if (page !== 'ports' && page !== g.category && !(page === 'runtime' && g.category === 'transport'))
      continue
    const branch = g.git?.branch ?? w?.branch ?? ''
    const project = g.projectId && data.workspaces.find((s) => s.local && s.projectId === g.projectId)
    const title =
      w?.project ??
      (project ? project.project : undefined) ??
      (g.projectId ? g.git?.root.split('/').at(-1) : null) ??
      'Sem vínculo'
    const label = g.name
    const meta = summarize([title, branch, kindNames[g.kind]])
    const extra = ports.length ? ':' + summarize(ports) : 'PID ' + p.pid
    const managed = g.managedId ? data.managed?.runs.find((r) => r.id === g.managedId) : undefined
    const state = managed
      ? statusNames[managed.status]
      : g.linked
        ? 'Vinculado'
        : g.category === 'transport'
          ? 'Transporte'
          : ports.length
            ? 'Escuta'
            : 'Ativo'
    entries.push({
      id: g.id,
      label,
      meta,
      state,
      tone:
        managed?.status === 'unhealthy' ? 'bad' : !w && !g.projectId && page === 'runtime' ? 'warn' : 'ok',
      extra,
      run: g,
      workspace: w,
      search: g.processes.map((p) => [p.pid, p.cwd, p.name, ...p.listeners].join(' ')).join(' '),
    })
  }
  if (page === 'docker' || page === 'ports') {
    for (const c of data.docker.containers) {
      if (!visible(c, scope, context)) continue
      const ports = c.bindings.flatMap((b) => b.published.map(portNumber))
      if (page === 'ports' && !ports.length) continue
      const w = spaces.get(c.workspaceId ?? '')
      const meta = summarize([c.project || w?.project || 'Sem vínculo', c.image])
      const state =
        c.state !== 'running'
          ? c.state === 'exited'
            ? 'Parado'
            : c.state
          : c.health === 'healthy'
            ? 'Saudável'
            : c.health === 'unhealthy'
              ? 'Falha'
              : c.health === 'starting'
                ? 'Iniciando'
                : 'Ativo'
      entries.push({
        id: c.id,
        label: c.service || c.name,
        meta,
        state,
        extra: ports.length ? ':' + summarize(ports) : c.id.slice(0, 8),
        tone: c.health === 'unhealthy' ? 'bad' : c.state === 'running' ? 'ok' : 'quiet',
        workspace: w,
        container: c,
        search: [c.name, c.id, c.cwd, c.ports, c.image].join(' '),
      })
    }
  }
  return entries.sort((a, b) =>
    page === 'docker'
      ? Number(b.container?.state === 'running') - Number(a.container?.state === 'running') ||
        a.label.localeCompare(b.label)
      : page === 'ports'
        ? parseInt(a.extra.slice(1)) - parseInt(b.extra.slice(1))
        : a.label.localeCompare(b.label),
  )
}
export const matches = (v: string, q: string) =>
  v
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .includes(
      q
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase(),
    )

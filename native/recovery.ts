import {
  type Control,
  type Origin,
  type Run,
  type Usage,
  type Recovery,
  canControl,
  live,
} from './control.ts'
import { localDocker } from './docker.ts'
import { ps } from './processes.ts'
import { DocaError, hash, encode, hostId } from './storage.ts'

export type Receipt = {
  host: string
  root: string
  runId: string
  origin: Origin
  owner: string
  consumers: string[]
  project: string
  mark: string
  context: string
  endpoint: string
  container: string
  network?: string
  started: string
  service: string
  port: number
}
const safeId = (id: string) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const collision = () =>
  new DocaError(
    'identity',
    'Não foi possível confirmar a propriedade do recurso anterior.',
    'Revise o contexto, a identidade e os consumidores. Nada será assumido pelo PID.',
  )
const busy = () =>
  new DocaError(
    'shared',
    'Existem consumidores, grupos ou recursos ativos.',
    'Confira o checkout e aguarde a saída das execuções antes de recuperar.',
  )
type Client = Awaited<ReturnType<typeof localDocker>>
export async function containerTime(c: Client, id: string) {
  if (!safeId(id)) throw collision()
  return c.exec(['inspect', '--type', 'container', '--format', '{{.State.StartedAt}}', id])
}
export async function checkNetwork(c: Client, id: string, project: string) {
  if (!safeId(id) || !/^doca-[a-f0-9]{14}$/.test(project)) throw collision()
  const info = await c.exec([
    'network',
    'inspect',
    id,
    '--format',
    '{{index .Labels "com.docker.compose.project"}} {{len .Containers}}',
  ])
  const [name, n] = info.split(' ')
  if (name !== project || !/^\d+$/.test(n)) throw collision()
  return Number(n)
}
export function pending(c: Receipt): Recovery {
  return {
    runId: c.runId,
    root: c.root,
    container: c.container,
    service: c.service,
    port: c.port,
    context: c.context,
    network: c.network,
  }
}
const error = () =>
  new DocaError(
    'docker_offline',
    'Não foi possível inspecionar o contexto Docker local.',
    'Confirme o engine e o contexto originais.',
  )
export async function reconcile(
  req: Control,
  receipt: Receipt,
  runs: Run[],
  resources: Usage[],
  owned: (c: Client, id: string, project: string, mark?: string) => Promise<boolean>,
) {
  const r = receipt
  if (
    !r ||
    r.host !== hostId() ||
    r.runId !== req.runId ||
    r.root !== req.root ||
    !safeId(r.container) ||
    !r.started ||
    !Array.isArray(r.consumers) ||
    !r.consumers.length
  )
    throw collision()
  const tracked = r.consumers.map((id) => runs.find((v) => v.id === id))
  if (tracked.some((v) => !v || !canControl(v, req.root, req.origin, req.owner)))
    throw new DocaError('not_owned', 'Os consumidores deste recurso não pertencem ao solicitante.')
  if (
    runs.some((v) => r.consumers.includes(v.id) && live(v.status)) ||
    resources.some((v) => v.container === r.container || v.port === r.port)
  )
    throw busy()
  const processes = await ps()
  if (tracked.some((v) => v?.identity && [...processes.values()].some((p) => p.group === v.identity!.group)))
    throw busy()
  const c = await localDocker().catch(() => {
    throw error()
  })
  if (c.context !== r.context || hash(c.endpoint) !== r.endpoint) throw collision()
  const list = async () =>
    c.exec(['ps', '--all', '--no-trunc', '--filter', 'id=' + r.container, '--format', '{{.ID}}'])
  const found = await list()
  if (
    found &&
    (found !== r.container ||
      !(await owned(c, found, r.project, r.mark)) ||
      (await containerTime(c, found)) !== r.started)
  )
    throw collision()
  const network = r.network
  if (network && !safeId(network)) throw collision()
  const currentNet = network
    ? await c.exec(['network', 'ls', '--no-trunc', '--filter', 'id=' + network, '--format', '{{.ID}}'])
    : ''
  if (currentNet && currentNet !== network) throw collision()
  const attached = currentNet ? await checkNetwork(c, currentNet, r.project) : 0
  if (attached > (found ? 1 : 0)) throw busy()
  if (found && currentNet && attached === 1) {
    const member = await c.exec([
      'network',
      'inspect',
      currentNet,
      '--format',
      '{{range $id, $_ := .Containers}}{{$id}}{{end}}',
    ])
    if (member !== found) throw busy()
  }
  const confirm = hash(encode([r, found, currentNet, attached, req.origin, req.owner]))
  const summary = { ...pending(r), found: !!found, networkFound: !!currentNet, confirm }
  if (!req.confirm) return summary
  if (req.confirm !== confirm)
    throw new DocaError('conflict', 'O estado mudou. Revise a recuperação novamente.')
  if (found) {
    if (!(await owned(c, found, r.project, r.mark)) || (await containerTime(c, found)) !== r.started)
      throw collision()
    await c.exec(['stop', '--timeout', '2', found])
    if (!(await owned(c, found, r.project, r.mark))) throw collision()
    await c.exec(['rm', found])
    if (await list()) throw busy()
  }
  if (currentNet) {
    if ((await checkNetwork(c, currentNet, r.project)) !== 0) throw busy()
    await c.exec(['network', 'rm', currentNet])
  }
  return { ...summary, released: true }
}

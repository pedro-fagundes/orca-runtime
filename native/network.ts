import { createConnection, createServer } from 'node:net'
import { get } from 'node:http'
import { DocaError } from './storage.ts'
import { ps, tcp, attachListeners } from './processes.ts'
import type { ProcessInfo } from './model.ts'
import type { Port } from './schema.ts'
export const loopback = '127.0.0.1'
export async function listeners() {
  const [table, raw] = await Promise.allSettled([ps(), tcp()])
  if (table.status !== 'fulfilled' || raw.status !== 'fulfilled')
    throw new DocaError('unavailable', 'Não foi possível verificar a propriedade das portas.')
  attachListeners(table.value, raw.value)
  return table.value
}
export function owners(rows: Map<number, ProcessInfo>, port: number) {
  return [...rows.values()].filter((p) => p.listeners.some((a) => a.endsWith(':' + port)))
}
export async function localPort(port: number) {
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    server.once('error', () =>
      reject(
        new DocaError(
          'port_busy',
          'A porta ' + port + ' não está disponível.',
          'Escolha outra porta ou examine o dono local.',
        ),
      ),
    )
    server.listen({ port, host: loopback, exclusive: true }, resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    server.close()
    throw new DocaError('port_busy', 'Não foi possível reservar a porta local.')
  }
  return { port: addr.port, release: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}
export async function proposePort(
  port: Port,
  requested: number | undefined,
  reserved: Set<number>,
  table: Map<number, ProcessInfo>,
) {
  const value = requested ?? port.value
  if (port.mode === 'fixed' && value !== port.value)
    throw new DocaError('fixed_port', 'A porta da receita é fixa.')
  const owner = owners(table, value)[0]
  if (!owner && !reserved.has(value)) {
    const probe = await localPort(value).catch(() => undefined)
    if (probe) {
      await probe.release()
      reserved.add(value)
      return { port: value, requested: value }
    }
  }
  if (port.mode === 'fixed' || requested != null)
    throw new DocaError(
      'port_busy',
      'Porta ' + value + ' ocupada' + (owner ? ' • ' + owner.name + ' (PID ' + owner.pid + ')' : '') + '.',
      'Confira o dono. O Doca não encerra processos externos.',
    )
  for (let tries = 0; tries < 10; tries++) {
    const probe = await localPort(0)
    await probe.release()
    if (!reserved.has(probe.port) && !owners(table, probe.port).length) {
      reserved.add(probe.port)
      return { port: probe.port, requested: value, ownerPid: owner?.pid }
    }
  }
  throw new DocaError('port_busy', 'Não foi possível sugerir outra porta.')
}
export function httpReady(port: number, path: string) {
  return new Promise<boolean>((resolve) => {
    const req = get(
      { host: loopback, port, path, agent: false, timeout: 1200, headers: { Connection: 'close' } },
      (res) => {
        const status = res.statusCode ?? 0
        res.destroy()
        resolve(status >= 200 && status < 300)
      },
    )
    req.setTimeout(1200, () => req.destroy())
    req.on('error', () => resolve(false))
  })
}
export function destination(port: number, protocol: 'tcp' | 'postgres' | 'redis') {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: loopback, port })
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      socket.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 1500)
    socket.once('error', () => finish(false))
    socket.once('close', () => {
      clearTimeout(timer)
      finish(false)
    })
    socket.once('connect', () => {
      if (protocol === 'tcp') return finish(true)
      if (protocol === 'postgres') socket.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]))
      if (protocol === 'redis') socket.write('*1\r\n$4\r\nPING\r\n')
    })
    socket.once('data', (data) =>
      finish(
        protocol === 'postgres'
          ? data.length === 1 && (data[0] === 83 || data[0] === 78)
          : /^\+PONG\r\n/.test(data.toString()),
      ),
    )
  })
}

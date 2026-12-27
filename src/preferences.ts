export function migrate(storage: Storage) {
  // These were the four local-only keys written by version 0.1. They can be absent in isolated frames.
  for (const name of ['theme', 'collapse', 'columns', 'filters']) {
    const old = 'orca.demo.' + name
    const value = storage.getItem(old)
    if (value === null) continue
    let data: unknown
    try {
      data = JSON.parse(value)
    } catch {
      continue
    }
    const key = 'doca.' + name
    if (storage.getItem(key) === null) {
      if (name === 'theme' && (data === 'light' || data === 'dark')) storage.setItem(key, value)
      if (name === 'collapse' && typeof data === 'boolean') storage.setItem(key, value)
      if (name === 'columns' && Array.isArray(data))
        storage.setItem(
          key,
          JSON.stringify(
            data.filter((x) => ['Serviço', 'Branch', 'Estado', 'Porta', 'Ativo há', 'Ambiente'].includes(x)),
          ),
        )
    }
    storage.removeItem(old)
  }
}
export function preference<T>(name: string, initial: T): T {
  try {
    const value = JSON.parse(localStorage.getItem('doca.' + name) ?? 'null')
    if (typeof value === typeof initial && value !== null) return value
  } catch {}
  return initial
}
export function remember(name: string, value: unknown) {
  try {
    localStorage.setItem('doca.' + name, JSON.stringify(value))
  } catch {}
}
try {
  migrate(localStorage)
} catch {
  /* A frame may forbid local storage. */
}

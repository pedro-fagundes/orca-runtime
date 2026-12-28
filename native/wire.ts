// Orca checks the response before serialization. Strip absent object fields, including
// nested ones, without mutating a shared snapshot or changing invalid array entries to null.
export function wire<T extends object>(value: T): T {
  const json = JSON.stringify(value, function (this: unknown, _key, item: unknown) {
    if (
      (item === undefined && Array.isArray(this)) ||
      (typeof item === 'number' && !Number.isFinite(item)) ||
      typeof item === 'function' ||
      typeof item === 'bigint' ||
      typeof item === 'symbol'
    )
      throw Object.assign(new Error('Valor incompatível com o painel.'), { code: 'incompatible' })
    return item
  })
  return JSON.parse(json) as T
}

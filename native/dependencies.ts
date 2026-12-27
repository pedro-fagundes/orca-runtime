// Browser-free parsers. The release build replaces this module with a readable, bundled ESM file.
import { parse } from 'yaml'
import { parse as toml } from 'smol-toml'
import satisfies from 'semver/functions/satisfies.js'
export function parseCompose(text: string): unknown {
  return parse(text, {
    schema: 'core',
    maxAliasCount: 20,
    prettyErrors: false,
    logLevel: 'silent',
    merge: true,
  })
}
export function pyproject(text: string): unknown {
  return toml(text)
}
export const meets = (v: string, range: string) => satisfies(v, range.replace(/,\s*/g, ' '), { loose: true })

import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
const licenses = await Promise.all(
  ['yaml', 'smol-toml', 'semver'].map(
    async (name) => name + '\n' + (await readFile('node_modules/' + name + '/LICENSE', 'utf8')),
  ),
)
await build({
  entryPoints: ['native/dependencies.ts'],
  platform: 'node',
  target: 'node20',
  bundle: true,
  minify: false,
  format: 'esm',
  outfile: 'worker/dependencies.js',
  legalComments: 'inline',
  banner: {
    js:
      '/*\n' +
      licenses.join('\n').replaceAll('*/', '* /') +
      '\n*/\nimport { createRequire as createNodeRequire } from "node:module"; const require=createNodeRequire(import.meta.url);',
  },
})

import { chmod } from 'node:fs/promises'
await chmod('worker/cli.js', 0o755)

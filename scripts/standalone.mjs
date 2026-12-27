import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
const read = (name) => readFile(join('dist', name), 'utf8')
let html = await read('index.html')
for (const [tag, src] of html.matchAll(
  /<(?:script [^>]*?src|link rel="stylesheet" [^>]*?href)="([.][^"]+)"[^>]*>(?:<\/script>)?/g,
)) {
  const content = await read(src)
  const block = src.endsWith('.js')
    ? '<script type="module">' + content.replaceAll('</script', '<\\/script') + '</script>'
    : '<style>' + content + '</style>'
  html = html.replace(tag, () => block)
}
if (html.includes('./assets/') || !html.includes('<style>') || !html.includes('<script type="module">'))
  throw Error('Confira o HTML gerado pelo Vite.')
// A Git install reads the committed HTML directly without npm, Vite or a local server.
await mkdir('panel', { recursive: true })
await writeFile('panel/index.html', html)
await writeFile('panel/THIRD_PARTY.md', await read('THIRD_PARTY.md'))

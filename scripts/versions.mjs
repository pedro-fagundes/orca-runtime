import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import semver from 'semver'

// Stable versions are the only public release channel. Local builds have their own sequence.
export function checkVersion(candidate, tags, development = false) {
  if (
    typeof candidate !== 'string' ||
    !candidate ||
    semver.valid(candidate) !== candidate ||
    !(development ? /^\d+\.\d+\.\d+(?:-dev\.[1-9]\d*)?$/ : /^\d+\.\d+\.\d+$/).test(candidate)
  )
    throw new Error(development ? 'Use X.Y.Z ou X.Y.Z-dev.N.' : 'Uma publicação exige X.Y.Z estável.')
  for (const tag of tags) {
    const previous = semver.valid(tag)
    if (previous && !semver.gt(candidate, previous))
      throw new Error(
        'A versão ' + candidate + ' precisa ser maior que ' + tag + '. Preserve as tags existentes.',
      )
  }
  return 'v' + candidate
}

const read = (file) => readFileSync(file, 'utf8')
const json = (file) => JSON.parse(read(file))
const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim()

export function metadata() {
  const pkg = json('package.json')
  const lock = json('package-lock.json')
  const manifest = json('orca-plugin.json')
  const model = read('native/model.ts')
  const current = pkg.version
  if (
    !current ||
    lock.version !== current ||
    lock.packages[''].version !== current ||
    manifest.version !== current ||
    !model.split('\n').includes("export const version = '" + current + "'")
  )
    throw new Error('Confira a versão no pacote, lockfile, manifesto e modelo.')
  return { pkg, lock, manifest, model, current }
}

export function run(mode, args) {
  const { pkg, lock, manifest, model, current } = metadata()
  if (!['set', 'check', 'tag'].includes(mode) || args.length !== (mode === 'set' ? 1 : 0))
    throw new Error('Use version:set -- VERSÃO, release:check ou release:tag.')
  const setting = mode === 'set'
  const candidate = setting ? args[0] : current
  const tags = git('tag', '--list').split('\n')
  if (setting) tags.push(current)
  const tag = checkVersion(candidate, tags, setting)
  const refs = git('ls-remote', '--refs', 'origin', 'refs/heads/main', 'refs/tags/*').split('\n')
  const main = refs.find((line) => line.endsWith('\trefs/heads/main'))?.split('\t')[0]
  if (!main) throw new Error('Não foi possível verificar a main de origin.')
  checkVersion(
    candidate,
    refs.filter((l) => l.includes('\trefs/tags/')).map((l) => l.split('\trefs/tags/')[1]),
    setting,
  )
  if (setting) {
    pkg.version = lock.version = lock.packages[''].version = manifest.version = candidate
    for (const [path, data] of [
      ['package.json', pkg],
      ['package-lock.json', lock],
      ['orca-plugin.json', manifest],
    ])
      writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
    writeFileSync(
      'native/model.ts',
      model.replace("export const version = '" + current + "'", "export const version = '" + candidate + "'"),
    )
    console.log('Doca ' + candidate + '. Execute npm run build para gerar o painel e o worker.')
    return
  }
  if (mode === 'tag') {
    const sha = git('rev-parse', 'HEAD')
    if (sha !== main || git('status', '--porcelain'))
      throw new Error('A tag exige um checkout limpo no commit integrado em origin/main.')
    git('tag', '-a', tag, '-m', 'Doca ' + candidate, sha)
    console.log('Tag local ' + tag + ' criada em ' + sha + '.')
  } else console.log(tag + ' disponível. As tags locais e de origin foram verificadas.')
}

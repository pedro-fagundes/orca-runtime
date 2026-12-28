import { run } from './versions.mjs'

try {
  run(process.argv[2], process.argv.slice(3))
} catch (error) {
  console.error('Doca • ' + error.message)
  process.exitCode = 1
}

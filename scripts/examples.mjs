import { mkdirSync, writeFileSync } from 'node:fs'
import { fixtures } from '../src/fixtures.ts'
import { proposal, recipeOptions, filesFor, promptFor } from '../src/agent-config.ts'

const snapshot = fixtures('Acessos separados')
for (const id of ['cotacao', 'boreal']) {
  const worktree = snapshot.worktrees.find((w) => w.id === id)
  const plan = proposal(snapshot, worktree)
  if (id === 'cotacao')
    Object.assign(plan, { env: 'Develop remoto', db: 'remote', aws: 'full', database: 'db' })
  const dir = 'examples/' + worktree.repo
  mkdirSync(dir + '/.orca', { recursive: true })
  const files = filesFor(worktree, plan, recipeOptions(snapshot, worktree))
  for (const [name, content] of Object.entries(files)) {
    const exampleName = name === 'AGENTS.md' ? 'AGENTS.example.md' : name
    writeFileSync(dir + '/' + exampleName, content + '\n')
  }
  writeFileSync(dir + '/PROMPT.md', promptFor(worktree, files) + '\n')
}

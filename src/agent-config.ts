import type { Recipe, Snapshot, Worktree, Start, Env, Db } from './model.ts'
import { createStore } from 'zustand/vanilla'

export type Plan = {
  recipes: string[]
  primary: string
  env: Env
  db: Db
  aws?: string
  database?: string
  port?: number
}
export function recipeOptions(s: Snapshot, w: Worktree) {
  return s.recipes.filter(
    (r) => r.projects.includes(w.project) && (w.branch ? r.id !== 'script' : r.id === 'script'),
  )
}
export function proposal(s: Snapshot, w: Worktree): Plan {
  const available = recipeOptions(s, w)
  return {
    recipes: available.map((r) => r.id),
    primary: available[0].id,
    env: 'Local',
    db: w.branch ? 'stack' : 'none',
  }
}
export function toStart(w: Worktree, plan: Plan, r: Recipe, occupied: number[]): Start {
  let port = r.port
  if (port && !r.fixed) while (occupied.includes(port)) port++
  return {
    worktree: w.id,
    origin: 'IA',
    recipe: r.id,
    env: plan.env,
    db: plan.db,
    profile: plan.aws,
    databaseProfile: plan.database,
    port,
  }
}
type Review = { plan: Plan; revision: number; files: Record<string, string> }
export const configs = createStore<Record<string, Review>>(() => ({}))
export function resetConfigs() {
  configs.setState({}, true)
}
export function saveConfig(w: Worktree, plan: Plan, recipes: Recipe[], expected: number) {
  const current = configs.getState()[w.id]
  if ((current?.revision ?? 0) !== expected) return false
  const selected = recipes.filter((r) => plan.recipes.includes(r.id))
  if (
    !selected.length ||
    !selected.some((r) => r.id === plan.primary) ||
    selected.some((r) => !r.projects.includes(w.project))
  )
    return false
  if (selected.some((r) => r.id === 'web') && !selected.some((r) => r.id === 'api')) return false
  configs.setState({
    [w.id]: { plan: structuredClone(plan), revision: expected + 1, files: filesFor(w, plan, selected) },
  })
  return true
}
export function filesFor(w: Worktree, plan: Plan, options: Recipe[]) {
  const recipes = options
    .filter((r) => plan.recipes.includes(r.id))
    .map((r) => {
      const [executable, ...args] = r.command.split(' ')
      return {
        id: r.id,
        cwd: '.',
        source: r.source,
        runtime: r.runtime,
        version: r.version,
        executable,
        args,
        port: r.port ? { preferred: r.port, policy: r.fixed ? 'fixed' : 'next-available' } : null,
        readiness: r.port ? { http: '/health', status: 200 } : { process: 'ready' },
        dependencies: r.id === 'web' ? ['api'] : [],
      }
    })
  const json = JSON.stringify(
    {
      schemaVersion: 1,
      project: w.project,
      repository: w.repo,
      root: '.',
      worktree: 'current',
      defaults: { recipe: plan.primary, environment: plan.env, database: plan.db },
      profiles: { aws: plan.aws, database: plan.database },
      policy: {
        strictExpiry: true,
        onExpiry: 'stop-dependents',
        resume: 'manual',
        preserveSharedVolumes: true,
      },
      recipes,
    },
    null,
    2,
  )
  const agent = [
    '## Runtime · ' + w.project,
    '',
    'Leia .orca/runtime.json a partir da raiz deste checkout. Confira branch, commit e caminho antes de iniciar.',
    '',
    'Selecione uma receita cadastrada. A padrão é ' +
      plan.primary +
      ' no ambiente ' +
      plan.env +
      '. Use somente as referências de perfil deste contexto.',
    '',
    'Consulte o inventário e valide as dependências. Se o bridge Runtime estiver disponível, envie startRecipe com o worktree atual, a receita e a origem IA. Registre o runId. Sem integração, reporte a pendência e não inicie serviços por fora.',
    '',
    'Não leia nem imprima segredos. Nunca use um perfil global como alternativa. Ao expirar um acesso, aguarde a renovação e uma retomada explícita.',
    '',
    'Confirme a prontidão e o dono da porta. Encerre apenas as execuções criadas por esta tarefa. Preserve processos externos e volumes compartilhados.',
  ].join('\n')
  return { '.orca/runtime.json': json, 'AGENTS.md': agent }
}
export function promptFor(w: Worktree, proposed: Record<string, string>) {
  return [
    'Configure o Runtime a partir da raiz do checkout de ' + w.project + ' (' + (w.branch || w.repo) + ').',
    'Verifique o caminho, o commit e os arquivos de origem. Leia as instruções existentes, identifique scripts Node ou Python e revise o Compose. Não copie valores de credenciais, arquivos .env ou tokens para a configuração.',
    'Compare os modelos abaixo com o projeto real. Gere o diff mínimo. Preserve blocos alheios em AGENTS.md e receitas locais. Em caso de conflito, mostre as alternativas. Aplique somente a configuração revisada. Não inicie aplicações durante a configuração.',
    'Os formatos e o bridge pertencem à proposta do Runtime. Não suponha comandos instalados. Valide o JSON ao terminar.',
    ...Object.entries(proposed).map(([name, content]) => name + '\n\n' + content),
  ].join('\n\n')
}

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  Box,
  Bot,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Cloud,
  Database,
  FlaskConical,
  FolderGit2,
  GitBranch,
  GitFork,
  KeyRound,
  LoaderCircle,
  Play,
  RotateCw,
  Server,
  Terminal,
} from 'lucide-react'
import {
  apiDb,
  apiPort,
  bridge,
  dormantApi,
  matchingApi,
  newWorktreePath,
  preflight,
  profileState,
  tunnelFor,
  useRuntime,
} from './bridge'
import { Badge, Modal, Status } from './ui'
import {
  alive,
  clock,
  dbNames,
  remaining,
  type Db,
  type Env,
  type LaunchSeed,
  type Profile,
  type Recipe,
  type Run,
  type Snapshot,
  type Start,
  type Worktree,
} from './model'
import './launch.css'

const stages = ['Contexto', 'Ambiente', 'Verificação']
const environments: Env[] = ['Local', 'Teste', 'Develop remoto', 'Homologação']
const dbOptions = [
  { id: 'stack', icon: Box, scope: 'LOCAL', label: 'Stack OrbStack', hint: 'PostgreSQL · 5433' },
  { id: 'local', icon: Database, scope: 'LOCAL', label: 'Banco existente', hint: 'PostgreSQL · 5432' },
  { id: 'test', icon: FlaskConical, scope: 'TESTE', label: 'Banco isolado', hint: 'PostgreSQL · 5434' },
  { id: 'remote', icon: Cloud, scope: 'REMOTO', label: 'Banco via túnel', hint: 'AWS · SSM ou SSH' },
] as const

const isRemote = (env: Env) => env === 'Develop remoto' || env === 'Homologação'
const suggestedDb = (env: Env): Db => (isRemote(env) ? 'remote' : env === 'Teste' ? 'test' : 'stack')
const suggestedProfile = (work: Worktree, env: Env) =>
  work.project === 'Boreal' ? 'sso' : env === 'Homologação' ? 'hml' : 'dev'
export const repoRecipes = (s: Snapshot, w: Worktree) =>
  s.recipes.filter(
    (r) => r.projects.includes(w.project) && (w.branch ? r.id !== 'script' : r.id === 'script'),
  )
const ports = (replace?: string) =>
  bridge.listPorts().filter((p) => p.protocol === 'TCP' && !(p.kind === 'run' && p.ownerId === replace))
function nextPort(port: number, replace?: string) {
  const used = new Set(ports(replace).map((p) => p.port))
  let current = port
  while (current <= 65535 && used.has(current)) current++
  if (current <= 65535) return current
  current = 1024
  while (current <= 65535 && used.has(current)) current++
  return current <= 65535 ? current : undefined
}
function suggestedPort(r: Recipe, s: Snapshot) {
  if (!r.port) return ''
  const fixed = r.fixed || s.scenario === 'Porta ocupada'
  return String(fixed ? r.port : (nextPort(r.port) ?? r.port))
}

function initialDraft(s: Snapshot, seed: LaunchSeed) {
  const work =
    s.worktrees.find((w) => w.id === seed.worktree) ??
    s.worktrees.find((w) => w.id === 'main') ??
    s.worktrees[0]
  const recipes = repoRecipes(s, work)
  const recipe =
    recipes.find((r) => r.id === seed.recipe) ?? recipes.find((r) => r.id === 'api') ?? recipes[0]
  const env = seed.env ?? 'Local'
  const priorWeb =
    seed.recipe === 'web' && seed.db === 'none' ? s.runs.find((r) => r.id === seed.replace) : undefined
  const priorApi = priorWeb && s.runs.find((r) => priorWeb.deps.includes(r.id) && r.recipe === 'api')
  return {
    worktree: work.id,
    recipe: recipe.id,
    env,
    db: seed.db ?? suggestedDb(env),
    port: seed.port == null ? suggestedPort(recipe, s) : String(seed.port),
    branch: seed.branch ?? '',
    profile: seed.profile ?? suggestedProfile(work, env),
    databaseProfile: seed.databaseProfile ?? priorApi?.databaseProfile ?? '',
  }
}

function branchError(branch: string, work: Worktree, sameRepo: Worktree[]) {
  if (!work.branch) return 'Esta pasta não usa Git. Selecione um repositório.'
  if (!branch) return 'Informe o nome da branch.'
  if (
    !/^[\p{L}0-9_][\p{L}0-9_.\/-]*$/u.test(branch) ||
    branch.endsWith('.') ||
    branch.includes('..') ||
    branch.split('/').some((v) => !v || v.startsWith('.') || v.endsWith('.lock')) ||
    branch === 'HEAD'
  )
    return 'Use um nome de branch válido, como feat/relatorios.'
  if (sameRepo.some((w) => w.branch === branch))
    return 'Já existe um worktree nesta branch. Selecione o checkout existente.'
}

function validity(p: Profile, now: number) {
  const state = profileState(p, now)
  const expiry =
    p.expires == null
      ? p.type === 'Longa duração'
        ? 'Sem expiração declarada'
        : 'Expiração desconhecida'
      : p.expires <= now
        ? 'Expirada'
        : 'Expira em ' + remaining(p.expires, now) + ' · ' + clock(p.expires) + ' BRT'
  const local =
    p.localUntil == null
      ? ''
      : ' · Prazo local ' + (p.localUntil <= now ? 'vencido' : clock(p.localUntil) + ' BRT')
  const issue = p.unavailable || p.renew ? state + ' · ' : ''
  return issue + expiry + local
}

function firstLimit(app: Profile | undefined, db: Profile | undefined, now: number) {
  if (!app || !db || app.id === db.id) return
  const appUntil = Math.min(app.expires ?? Infinity, app.localUntil ?? Infinity)
  const dbUntil = Math.min(db.expires ?? Infinity, db.localUntil ?? Infinity)
  const limit = Math.min(appUntil, dbUntil)
  if (!Number.isFinite(limit) || limit <= now) return
  const source = appUntil === dbUntil ? 'dos dois perfis' : dbUntil < appUntil ? 'do banco' : 'da aplicação'
  return 'Parada prevista em ' + remaining(limit, now) + ' pelo prazo ' + source + '.'
}

function ProfileInfo({ profile, now, shared = false }: { profile: Profile; now: number; shared?: boolean }) {
  const state = profileState(profile, now)
  const alert =
    state === 'Expira em breve' ||
    (profile.localUntil != null && profile.localUntil > now && profile.localUntil - now <= 600000)
  return (
    <div className="lr-caption lr-profile-meta muted">
      {shared ? (
        <span>Mesmo perfil da aplicação</span>
      ) : (
        <>
          <span title="Conta e função esperadas">
            {profile.account} / {profile.role}
          </span>
          <span>
            {profile.validated && !profile.unavailable && !profile.renew
              ? 'Identidade confirmada às ' + clock(profile.validated)
              : 'Identidade pendente'}
          </span>
        </>
      )}
      <span className={alert ? 'lr-warn' : ''}>{validity(profile, now)}</span>
    </div>
  )
}

function Progress({ run, s }: { run: Run; s: Snapshot }) {
  const work = s.worktrees.find((w) => w.id === run.worktree)
  const ready = run.state === 'Pronto'
  const pending = ['Preparando', 'Iniciando', 'Parando'].includes(run.state)
  const phases = [
    { name: 'Checkout', value: work?.path ?? run.path },
    {
      name: 'Dependências',
      value: [dbNames[run.db], run.tunnel && 'Túnel', run.deps.length > 0 && 'API']
        .filter(Boolean)
        .join(' · '),
    },
    {
      name: 'Processos',
      value: run.processes.length ? run.processes.map((p) => 'PID ' + p.pid).join(' · ') : run.command,
    },
    {
      name: 'Prontidão',
      value: run.port ? 'localhost:' + run.port + ' · Verificação do serviço' : 'Confirmação da tarefa',
    },
  ]
  const current = ready
    ? phases.length
    : run.state === 'Preparando'
      ? 1
      : run.state === 'Parando'
        ? 0
        : run.processes.length
          ? 3
          : 2
  return (
    <div className="lr-form">
      <div className="lr-page" aria-live="polite">
        <div className="lr-row lr-between">
          <div className="lr-head">
            {run.name} · {work?.branch || work?.repo} · {run.env}
          </div>
          <Status state={run.state} />
        </div>
        <dl className="lr-checklist">
          {phases.map((phase, i) => (
            <div key={phase.name} className="lr-check">
              {i < current ? (
                <CircleCheck className="lr-ok" />
              ) : i > current ? (
                <CircleDashed className="muted" />
              ) : pending ? (
                <LoaderCircle className="lr-spin" />
              ) : (
                <CircleX className="lr-fail" />
              )}
              <dt>{phase.name}</dt>
              <dd className={'lr-value muted' + (i === 0 ? ' lr-path mono' : '')}>{phase.value}</dd>
            </div>
          ))}
        </dl>
        {run.reason && (
          <div className="lr-note lr-error">
            <CircleAlert />
            {run.reason}
          </div>
        )}
      </div>
    </div>
  )
}

type Props = {
  seed: LaunchSeed
  onClose: () => void
  onStarted: (id: string) => void
  onRenew: (id: string) => void
}
export function Launch({ seed, onClose, onStarted, onRenew }: Props) {
  const s = useRuntime()
  const formId = useId()
  const replacing = s.runs.find((r) => r.id === seed.replace)
  const restart = !!replacing && alive(replacing)
  const first = seed.replace ? 1 : 0
  const impacted = restart
    ? s.runs.filter((r) => alive(r) && r.deps.includes(replacing.id)).map((r) => r.name)
    : []
  const [step, setStep] = useState(first)
  const [draft, setDraft] = useState(() => initialDraft(s, seed))
  const [create, setCreate] = useState(seed.branch != null)
  const [error, setError] = useState<string>()
  const [started, setStarted] = useState<string>()
  const run = s.runs.find((r) => r.id === started)
  const form = useRef<HTMLFormElement>(null)
  const action = useRef(onStarted)
  action.current = onStarted

  useEffect(() => {
    if (!started || run?.state !== 'Pronto') return
    const timer = window.setTimeout(() => action.current(started), 650)
    return () => window.clearTimeout(timer)
  }, [run?.state, started])

  const work = s.worktrees.find((w) => w.id === draft.worktree)!
  const projects = [...new Set(s.worktrees.map((w) => w.project))]
  const projectWork = s.worktrees.filter((w) => w.project === work.project)
  const repos = [...new Set(projectWork.map((w) => w.repo))]
  const sameRepo = projectWork.filter((w) => w.repo === work.repo)
  const recipes = repoRecipes(s, work)
  const recipe = recipes.find((r) => r.id === draft.recipe)!
  const needsProfile = draft.db === 'remote' || isRemote(draft.env)
  const profile = needsProfile ? s.profiles.find((p) => p.id === draft.profile) : undefined
  const canShare = !!profile && profile.scope !== 'AWS'
  const chosenDatabaseId =
    draft.databaseProfile && draft.databaseProfile !== profile?.id
      ? draft.databaseProfile
      : canShare
        ? undefined
        : 'db'
  const viaApi = recipe.id === 'web' && draft.db === 'none'
  const port = recipe.port ? Number(draft.port) : undefined
  const invalidPort =
    !!recipe.port && (!/^\d{1,5}$/.test(draft.port) || Number(port) < 1 || Number(port) > 65535)
  const branch = draft.branch.trim()
  const branchIssue = create ? branchError(branch, work, sameRepo) : undefined
  const path = create && !branchIssue ? newWorktreePath(work, branch) : work.path
  const input: Start = {
    worktree: work.id,
    recipe: recipe.id,
    env: draft.env,
    db: draft.db,
    port,
    profile: profile?.id,
    databaseProfile: draft.db === 'remote' || (viaApi && isRemote(draft.env)) ? chosenDatabaseId : undefined,
    origin: seed.origin,
    branch: create ? branch : undefined,
    replace: seed.replace,
  }
  const problems = preflight(s, input)
  const owner = port ? ports(seed.replace).find((p) => p.port === port) : undefined
  const alt =
    port && !invalidPort && !recipe.fixed && (owner || problems.port)
      ? nextPort(port + 1, seed.replace)
      : undefined
  const api = recipe.id === 'web' ? matchingApi(s, input) : undefined
  const dormant = viaApi && !api ? dormantApi(s, input) : undefined
  const effectiveDb = viaApi ? (api?.db ?? apiDb(s, input)) : draft.db
  const showDatabaseProfile = effectiveDb === 'remote'
  const databaseProfile = showDatabaseProfile
    ? s.profiles.find((p) => p.id === (input.databaseProfile ?? profile?.id))
    : undefined
  if (viaApi && !api && effectiveDb !== 'none') {
    const child = preflight(s, {
      ...input,
      recipe: 'api',
      port: apiPort(s, input),
      db: effectiveDb,
      replace: dormant?.id,
    })
    if (child.database) problems.database = 'API · ' + child.database
    if (child.tunnel) problems.tunnel = 'API · ' + child.tunnel
    if (child.databaseCredential) problems.databaseCredential = 'API · ' + child.databaseCredential
  }
  const dbChoice = dbOptions.find((o) => o.id === effectiveDb)
  const dbLabel = dbChoice ? dbChoice.scope + ' · ' + dbChoice.label + ' · ' + dbChoice.hint : dbNames.none
  const tunnel = databaseProfile ? tunnelFor(s, databaseProfile) : undefined
  const target = (viaApi ? 'Web sem banco · API · ' : '') + (tunnel ? 'REMOTO · ' + tunnel.target : dbLabel)
  const tunnelLabel = tunnel
    ? [
        tunnel.type,
        'localhost:' + tunnel.port,
        tunnel.connected && tunnel.reachable ? 'Conectado' : 'Conectar ao iniciar',
      ].join(' · ')
    : 'Dispensado'
  const dependencyLabel =
    recipe.id === 'web'
      ? 'API na porta ' + apiPort(s, input) + (api ? ' · Reutilizar' : ' · Iniciar antes da web')
      : 'Receita verificada · ' + recipe.source
  const checks = [
    ['directory', 'Diretório', path],
    ['runtime', 'Runtime', recipe.runtime + ' ' + recipe.version + ' · ' + recipe.command],
    ['dependencies', 'Dependências', dependencyLabel],
    [
      'port',
      'Porta',
      port
        ? 'localhost:' +
          port +
          (owner
            ? ' · Ocupada'
            : restart && replacing.port === port
              ? ' · Reutilizar ao reiniciar'
              : ' · Disponível')
        : 'Sem porta TCP',
    ],
    ['database', 'Banco', target],
    ['tunnel', 'Túnel', tunnelLabel],
    [
      'credential',
      'Perfil AWS',
      profile
        ? profile.name + ' v' + profile.version + ' · ' + profile.type + ' · ' + validity(profile, s.now)
        : 'Dispensado',
    ],
    ...(showDatabaseProfile
      ? [
          [
            'databaseCredential',
            'Perfil do banco',
            databaseProfile
              ? databaseProfile.id === profile?.id
                ? 'Mesmo perfil · ' + databaseProfile.name
                : databaseProfile.name +
                  ' v' +
                  databaseProfile.version +
                  ' · ' +
                  databaseProfile.type +
                  ' · ' +
                  validity(databaseProfile, s.now)
              : 'Selecione um perfil para o banco.',
          ] as const,
        ]
      : []),
  ] as const
  const firstDeadline = firstLimit(profile, databaseProfile, s.now)
  const issueCount = checks.filter(([key]) => !!problems[key]).length
  const blocked = !!branchIssue || (step >= 1 && invalidPort) || (step === 2 && issueCount > 0)
  const patch = (part: Partial<typeof draft>) => {
    setDraft((d) => ({ ...d, ...part }))
    setError(undefined)
  }
  function go(to: number) {
    setStep(to)
    setError(undefined)
    window.requestAnimationFrame(() => {
      const node = form.current?.querySelector<HTMLElement>('[aria-current="step"]')
      node?.focus({ preventScroll: true })
      node?.scrollIntoView({ block: 'nearest' })
    })
  }
  function selectWork(w: Worktree) {
    const list = repoRecipes(s, w)
    const r = list.find((v) => v.id === draft.recipe) ?? list[0]
    const reset = w.repo !== work.repo || w.project !== work.project
    if (reset) setCreate(false)
    patch({
      worktree: w.id,
      recipe: r.id,
      profile: reset ? suggestedProfile(w, draft.env) : draft.profile,
      databaseProfile: reset ? '' : draft.databaseProfile,
      port: r.id === recipe.id ? draft.port : suggestedPort(r, s),
      branch: reset ? '' : draft.branch,
    })
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (blocked || started) return
    if (step < 2) return go(step + 1)
    const result = bridge.startRecipe(input)
    if (!result.ok || !result.id)
      return setError(result.error ?? 'Confira a configuração antes de tentar novamente.')
    setStarted(result.id)
    form.current?.closest('.modal-body')?.scrollTo(0, 0)
  }

  const title = restart ? 'Reiniciar execução' : 'Nova execução'
  if (run)
    return (
      <Modal
        title="Progresso da execução"
        width={600}
        onClose={onClose}
        footer={
          <button className="btn primary" onClick={() => onStarted(run.id)}>
            Ver execução
          </button>
        }
      >
        <Progress run={run} s={s} />
      </Modal>
    )

  const submitLabel = step === 0 ? 'Continuar' : step === 1 ? 'Verificar' : restart ? 'Reiniciar' : 'Iniciar'
  const footer = (
    <>
      <button type="button" className="btn ghost" style={{ marginRight: 'auto' }} onClick={onClose}>
        Cancelar
      </button>
      {step > first && (
        <button type="button" className="btn" onClick={() => go(step - 1)}>
          Voltar
        </button>
      )}
      <button
        type="submit"
        className="btn primary"
        form={formId}
        disabled={blocked}
        title={
          blocked
            ? branchIssue || (invalidPort ? 'Informe uma porta válida.' : 'Resolva os itens em destaque.')
            : undefined
        }
      >
        {step === 2 && (restart ? <RotateCw /> : <Play />)}
        {submitLabel}
      </button>
    </>
  )
  const useAlt =
    alt != null ? (
      <button
        type="button"
        className="btn small"
        onClick={() => {
          patch({ port: String(alt) })
          bridge.record(
            'Porta ' + alt + ' selecionada no lugar de ' + port + '. O processo original foi preservado.',
          )
        }}
      >
        Usar {alt}
      </button>
    ) : null
  const renew = (p?: Profile, isDatabase = false) =>
    p ? (
      <button type="button" className="btn small" onClick={() => onRenew(p.id)}>
        {isDatabase ? 'Atualizar credencial do banco' : 'Atualizar credencial'}
      </button>
    ) : null
  return (
    <Modal title={title} width={600} onClose={onClose} footer={footer}>
      <form id={formId} ref={form} className="lr-form" onSubmit={submit} noValidate>
        <ol
          className="lr-steps"
          aria-label="Etapas"
          style={{ gridTemplateColumns: 'repeat(' + (3 - first) + ', minmax(0, 1fr))' }}
        >
          {stages.map(
            (label, i) =>
              i >= first && (
                <li key={label}>
                  <button
                    type="button"
                    onClick={() => go(i)}
                    disabled={i > step && (blocked || i > step + 1)}
                    aria-current={i === step ? 'step' : undefined}
                    title={
                      i > step && blocked
                        ? 'Corrija os dados da etapa atual.'
                        : i > step + 1
                          ? 'Confira o ambiente antes de verificar.'
                          : undefined
                    }
                  >
                    <span className="lr-index">{i < step ? <Check size={12} /> : i + 1 - first}</span>
                    {label}
                  </button>
                </li>
              ),
          )}
        </ol>
        {step === 0 && (
          <div className="lr-page">
            <div className="lr-grid">
              <label className="lr-field">
                <span className="lr-head">Projeto</span>
                <select
                  value={work.project}
                  onChange={(e) => selectWork(s.worktrees.find((w) => w.project === e.target.value)!)}
                >
                  {projects.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label className="lr-field">
                <span className="lr-head">Repositório ou pasta</span>
                <select
                  value={work.repo}
                  onChange={(e) => selectWork(projectWork.find((w) => w.repo === e.target.value)!)}
                >
                  {repos.map((repo) => (
                    <option key={repo}>{repo}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="lr-set">
              <div className="lr-row lr-between">
                <label htmlFor={formId + 'work'} className="lr-head">
                  <GitBranch />
                  {create ? 'Worktree de origem' : work.branch ? 'Worktree existente' : 'Pasta sem Git'}
                </label>
                {work.branch && (
                  <button
                    type="button"
                    className="lr-link"
                    aria-pressed={create}
                    onClick={() => {
                      setCreate(!create)
                      setError(undefined)
                    }}
                  >
                    <GitFork />
                    {create ? 'Usar existente' : 'Criar worktree'}
                  </button>
                )}
              </div>
              <div className={create ? 'lr-grid' : 'lr-field'}>
                <select
                  id={formId + 'work'}
                  value={work.id}
                  onChange={(e) => selectWork(sameRepo.find((w) => w.id === e.target.value)!)}
                >
                  {sameRepo.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.branch ? w.branch + ' · ' + w.commit : w.path}
                    </option>
                  ))}
                </select>
                {create && (
                  <input
                    list={formId + 'branches'}
                    aria-label="Branch do novo worktree"
                    placeholder="Branch · feat/relatorios"
                    value={draft.branch}
                    maxLength={80}
                    onChange={(e) => patch({ branch: e.target.value })}
                    autoComplete="off"
                    autoFocus
                    spellCheck={false}
                  />
                )}
                <datalist id={formId + 'branches'}>
                  {['feat/relatorios', 'fix/ordenacao', 'release/preview']
                    .filter((b) => !sameRepo.some((w) => w.branch === b))
                    .map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                </datalist>
              </div>
              {branchIssue ? (
                <span role="status" className="lr-caption lr-warn">
                  {branchIssue}
                </span>
              ) : (
                <span className="lr-caption mono lr-path muted">{path}</span>
              )}
              {create && (
                <span className="lr-caption muted">
                  O checkout será criado em outra pasta. A branch {work.branch} será preservada.
                </span>
              )}
            </div>
            <div className="lr-set">
              <div className="lr-row lr-between">
                <label htmlFor={formId + 'recipe'} className="lr-head">
                  Receita
                </label>
                <span className="lr-caption muted">{recipe.source}</span>
              </div>
              <select
                id={formId + 'recipe'}
                value={recipe.id}
                onChange={(e) => {
                  const r = recipes.find((v) => v.id === e.target.value)!
                  patch({ recipe: r.id, port: suggestedPort(r, s) })
                }}
              >
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.runtime} {r.version}
                  </option>
                ))}
              </select>
              {seed.recipe && !recipes.some((r) => r.id === seed.recipe) && (
                <div className="lr-caption lr-warn">
                  A receita de origem não existe nesta pasta. Confira a seleção ou escolha outro repositório.
                </div>
              )}
              <div className="lr-note">
                <Terminal />
                <div className="lr-main">
                  <span>{recipe.command}</span>
                  <div className="lr-caption muted">
                    {recipe.port
                      ? 'Porta ' + (recipe.fixed ? 'fixa' : 'padrão') + ' ' + recipe.port
                      : 'Sem porta TCP'}
                    {recipe.id === 'web' && ' · Depende da API'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        {step === 1 && (
          <div className="lr-page">
            {replacing && (
              <div className="lr-note">
                <RotateCw />
                <div className="lr-main">
                  <strong>{replacing.name}</strong> · {work.branch || work.repo}
                  <div className="lr-caption muted">
                    {restart
                      ? 'As mudanças serão aplicadas ao reiniciar.'
                      : 'Estas escolhas valem para a próxima execução.'}{' '}
                    Banco atual · {dbNames[replacing.db]}
                  </div>
                </div>
              </div>
            )}
            <div className="lr-grid">
              <label className="lr-field">
                <span className="lr-head">Ambiente</span>
                <select
                  value={draft.env}
                  onChange={(e) => {
                    const env = e.target.value as Env
                    patch({
                      env,
                      db: suggestedDb(env),
                      profile: suggestedProfile(work, env),
                      databaseProfile: '',
                    })
                  }}
                >
                  {environments.map((env) => (
                    <option key={env}>{env}</option>
                  ))}
                </select>
              </label>
              <label className="lr-field">
                <span className="lr-head">{recipe.fixed ? 'Porta fixa da receita' : 'Porta local'}</span>
                {recipe.port ? (
                  <input
                    className="mono"
                    inputMode="numeric"
                    maxLength={5}
                    value={draft.port}
                    onChange={(e) => patch({ port: e.target.value })}
                    readOnly={recipe.fixed}
                    aria-invalid={invalidPort || !!problems.port}
                  />
                ) : (
                  <div className="lr-noport muted">Sem porta TCP</div>
                )}
              </label>
            </div>
            {invalidPort ? (
              <div role="status" className="lr-note lr-error">
                <CircleAlert />
                Use uma porta entre 1 e 65535.
              </div>
            ) : (
              owner && (
                <div role="status" className="lr-note lr-warning">
                  <CircleAlert />
                  <div className="lr-main lr-row lr-between">
                    <span>
                      Porta {port} em uso por {owner.owner}
                      {owner.pid ? ' · PID ' + owner.pid : ''}.{recipe.fixed ? ' Escolha outra receita.' : ''}
                    </span>
                    {useAlt}
                  </div>
                </div>
              )
            )}
            <div className="lr-set" role="radiogroup" aria-label="Banco de dados">
              <div className="lr-row lr-between">
                <span className="lr-head">
                  <Server />
                  Banco de dados
                </span>
                <label className={'lr-none' + (draft.db === 'none' ? ' lr-on' : '')}>
                  <input
                    type="radio"
                    name="db"
                    value="none"
                    checked={draft.db === 'none'}
                    onChange={() => patch({ db: 'none' })}
                  />
                  Sem banco
                </label>
              </div>
              <div className="lr-grid lr-choices">
                {dbOptions.map(({ icon: Icon, id, label, scope, hint }) => (
                  <label key={id} className={'lr-choice' + (draft.db === id ? ' lr-on' : '')}>
                    <input
                      type="radio"
                      name="db"
                      checked={draft.db === id}
                      value={id}
                      onChange={() => patch({ db: id })}
                    />
                    <span className="lr-target">
                      <span className="lr-head">
                        <Icon />
                        {label}
                      </span>
                      <span className={'lr-tag lr-' + id}>{scope}</span>
                    </span>
                    <span className="lr-caption lr-row lr-between muted">
                      {hint}
                      {draft.db === id && <Check size={14} />}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            {needsProfile && (
              <div className="lr-set">
                <div className={showDatabaseProfile ? 'lr-grid lr-profiles' : 'lr-profiles'}>
                  <div className="lr-field">
                    <div className="lr-row lr-between">
                      <label htmlFor={formId + 'aws'} className="lr-head">
                        <KeyRound /> Perfil AWS
                      </label>
                      <span className="lr-caption muted">{s.strict ? 'Modo estrito' : 'Modo flexível'}</span>
                    </div>
                    <select
                      id={formId + 'aws'}
                      value={draft.profile}
                      onChange={(e) => patch({ profile: e.target.value })}
                    >
                      {s.profiles
                        .filter((p) => p.scope !== 'Banco')
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.type} · {profileState(p, s.now)}
                          </option>
                        ))}
                    </select>
                    {profile && <ProfileInfo profile={profile} now={s.now} />}
                  </div>
                  {showDatabaseProfile && (
                    <div className="lr-field">
                      <div className="lr-row lr-between">
                        <label className="lr-head" htmlFor={formId + 'db-profile'}>
                          <Database /> Perfil do banco
                        </label>
                        <span className="lr-caption muted">
                          {viaApi ? 'API · ' : ''}
                          {tunnel?.type ?? 'Túnel'}
                        </span>
                      </div>
                      <select
                        id={formId + 'db-profile'}
                        value={input.databaseProfile ?? ''}
                        onChange={(e) => patch({ databaseProfile: e.target.value })}
                      >
                        {canShare && (
                          <option value="">
                            Usar {profile.name} · {profile.type}
                          </option>
                        )}
                        {s.profiles
                          .filter((p) => p.scope !== 'AWS' && p.id !== profile?.id)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} · {p.type} · {profileState(p, s.now)}
                            </option>
                          ))}
                      </select>
                      {databaseProfile && (
                        <ProfileInfo
                          profile={databaseProfile}
                          now={s.now}
                          shared={databaseProfile.id === profile?.id}
                        />
                      )}
                    </div>
                  )}
                </div>
                {problems.credential && (
                  <div className="lr-note lr-warning">
                    <CircleAlert />
                    <div className="lr-main">
                      <span>{problems.credential}</span>
                      <div className="lr-row">{renew(profile)}</div>
                    </div>
                  </div>
                )}
                {problems.databaseCredential && (
                  <div className="lr-note lr-warning">
                    <CircleAlert />
                    <div className="lr-main">
                      <span>{problems.databaseCredential}</span>
                      <div className="lr-row">{renew(databaseProfile, true)}</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {step === 2 && (
          <div className="lr-page">
            <div className="lr-summary">
              <div className="lr-row lr-between">
                <div className="lr-head">
                  <FolderGit2 />
                  {recipe.name} · {work.repo}
                  {seed.origin === 'IA' && (
                    <Badge tone="blue">
                      <Bot />
                      Via IA
                    </Badge>
                  )}
                </div>
                <Badge tone={isRemote(draft.env) ? 'purple' : draft.env === 'Teste' ? 'amber' : 'blue'}>
                  {draft.env}
                </Badge>
              </div>
              <div className="lr-caption muted">
                {work.project} ·{' '}
                {create ? 'Criar ' + branch + ' a partir de ' + work.branch : work.branch || 'Pasta sem Git'}
                {work.commit && ' · ' + work.commit}
              </div>
              {restart && (
                <div className="lr-caption lr-warn">
                  A execução {replacing.id} será interrompida antes do novo início.
                  {impacted.length > 0 && ' Dependentes afetados · ' + impacted.join(', ')}
                </div>
              )}
            </div>
            <dl className="lr-checklist" aria-label="Verificações antes de iniciar">
              {checks.map(([key, label, value]) => {
                const problem = problems[key]
                return (
                  <div key={key} className="lr-check">
                    {problem ? <CircleX className="lr-fail" /> : <CircleCheck className="lr-ok" />}
                    <dt className={problem ? 'lr-fail' : ''}>{label}</dt>
                    <dd
                      className={
                        'lr-value ' +
                        (problem ? 'lr-fail' : 'muted' + (key === 'directory' ? ' lr-path mono' : ''))
                      }
                    >
                      {problem || value}
                      {problem && (
                        <div className="lr-row lr-fix">
                          {key === 'port' &&
                            !(recipe.fixed && first) &&
                            (useAlt ?? (
                              <button
                                type="button"
                                className="lr-link"
                                onClick={() => go(recipe.fixed ? 0 : 1)}
                              >
                                {recipe.fixed ? 'Rever receita' : 'Ajustar porta'}
                              </button>
                            ))}
                          {key === 'credential' && renew(profile)}
                          {key === 'databaseCredential' && renew(databaseProfile, true)}
                          {key === 'database' && !s.docker && (
                            <button type="button" className="btn small" onClick={() => bridge.retryDocker()}>
                              Tentar novamente
                            </button>
                          )}
                          {(key === 'runtime' || key === 'directory' || key === 'dependencies') && !first && (
                            <button type="button" className="lr-link" onClick={() => go(0)}>
                              Rever contexto
                            </button>
                          )}
                          {(key === 'tunnel' ||
                            key === 'database' ||
                            key === 'credential' ||
                            key === 'databaseCredential') && (
                            <button type="button" className="lr-link" onClick={() => go(1)}>
                              Rever ambiente
                            </button>
                          )}
                        </div>
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
            {issueCount === 0 && firstDeadline && <div className="lr-caption lr-warn">{firstDeadline}</div>}
            {issueCount > 0 && (
              <div className="lr-caption lr-warn" role="status">
                {issueCount === 1
                  ? 'Resolva o item em destaque para iniciar.'
                  : 'Resolva os ' + issueCount + ' itens em destaque para iniciar.'}
              </div>
            )}
            {error && (
              <div className="lr-note lr-error" role="alert">
                <CircleAlert />
                {error}
              </div>
            )}
          </div>
        )}
      </form>
    </Modal>
  )
}

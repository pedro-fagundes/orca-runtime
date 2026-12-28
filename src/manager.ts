import { useState, useEffect, useRef } from 'react'
import type { Snapshot, Workspace } from '../native/model.ts'
import type { Config, Recipe } from '../native/schema.ts'
import type { Detection } from '../native/discovery.ts'
import type { RecordEntry } from '../native/config.ts'
import type { Project } from '../native/panel.ts'
import type { LogLine, Plan, Run, Result } from '../native/control.ts'
import { invoke } from './operations.ts'
import { bridge } from './bridge.ts'

type Review = {
  confirm: string
  revision: string
  source: 'diff' | 'import'
  changes: {
    kind: 'recipes' | 'resources' | 'databases'
    id: string
    op: 'add' | 'remove' | 'change'
    before?: unknown
    after?: unknown
  }[]
  value: RecordEntry
}
export type Tab = 'start' | 'runs' | 'config' | 'tree' | 'access'
export type Args = { data: Snapshot; active?: Workspace; focusId?: string; close: () => void }
export function entry(r: Recipe) {
  const e = r.entry
  return e.kind === 'package'
    ? e.manager + ' run ' + e.script
    : e.kind === 'file'
      ? r.runtime + ' ' + e.path
      : 'python -m ' + e.name + ' ' + (e.target ?? '')
}
export function useManager({ data, active, focusId }: Args) {
  const [tab, setTab] = useState<Tab>(focusId ? 'runs' : 'start')
  const [projects, setProjects] = useState<Project[]>([])
  const [key, setKey] = useState('')
  const [filter, setFilter] = useState('')
  const [current, setCurrent] = useState<RecordEntry>()
  const [draft, setDraft] = useState<Config>()
  const [canImport, setCanImport] = useState(false)
  const [recipe, choose] = useState('')
  const [port, setPort] = useState('')
  const [runId, setRun] = useState(focusId)
  const [recovery, setRecovery] = useState<Result['recovery']>()
  const [logs, setLogs] = useState<LogLine[]>()
  const [review, setReview] = useState<Review>()
  const [plan, setPlan] = useState<Plan>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [branch, setBranch] = useState('')
  const [source, setSource] = useState('')
  const [branches, setBranches] = useState<{ branch: string; head: string }[]>([])
  const [tree, setTree] = useState<{ confirm: string; path: string }>()
  const latest = useRef<AbortController | undefined>(undefined)
  const project = projects.find((p) => p.key === key)
  const selected = draft?.recipes.find((r) => r.id === recipe)
  const runs = data.managed?.runs.filter((r) => r.root === project?.root).reverse() ?? []
  const run = runs.find((r) => r.id === runId)
  const modified = JSON.stringify(current?.config) !== JSON.stringify(draft)
  function reset() {
    setRecovery(undefined)
    setPlan(undefined)
    setReview(undefined)
    setPort('')
    setLogs(undefined)
    setTree(undefined)
    setError('')
    setNotice('')
  }
  async function task(fn: (signal: AbortSignal) => Promise<void>) {
    latest.current?.abort()
    const controller = (latest.current = new AbortController())
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  async function reload(k: string, signal: AbortSignal) {
    setCurrent(undefined)
    setDraft(undefined)
    setCanImport(false)
    setBranches([])
    if (!k) return
    const rec = await invoke<{ value: RecordEntry; canImport: boolean }>({ key: k, action: 'config' }, signal)
    setCanImport(rec.canImport)
    setCurrent(rec.value)
    setDraft(rec.value.config)
    choose(rec.value.config.recipes[0]?.id ?? '')
  }
  async function catalog(signal: AbortSignal, focus?: string) {
    const list = await invoke<Project[]>({ action: 'catalog' }, signal)
    const root = focus ?? data.managed?.runs.find((r) => r.id === focusId)?.root
    const picked =
      list.find((v) => v.root === root) ??
      (active?.local && !active.home && active.exists ? list.find((v) => v.root === active.path) : undefined)
    setProjects(list)
    setKey(picked?.key ?? '')
    await reload(picked?.key ?? '', signal)
  }
  useEffect(() => {
    void task((s) => catalog(s))
    return () => latest.current?.abort()
  }, [])
  function changeProject(k: string) {
    reset()
    setKey(k)
    setRun(undefined)
    setTab('start')
    void task((s) => reload(k, s))
  }
  function changeTab(t: Tab) {
    reset()
    setTab(t)
    if (t === 'tree' && key)
      void task(async (signal) => {
        const list = await invoke<{ branch: string; head: string }[]>({ action: 'branches', key }, signal)
        setBranches(list)
        setSource(list.find((r) => r.branch === project?.branch)?.branch ?? list[0]?.branch ?? '')
      })
  }
  function edit(changes: Partial<Recipe>) {
    if (!draft) return
    setDraft({ ...draft, recipes: draft.recipes.map((r) => (r.id !== recipe ? r : { ...r, ...changes })) })
    setReview(undefined)
    setPlan(undefined)
  }
  function replaceDraft(next: Config, id = recipe) {
    reset()
    setDraft(next)
    choose(id)
  }
  function readDeclarations() {
    void task(async (signal) => {
      const {
        root: _,
        proposal: __,
        ...detection
      } = await invoke<Detection>({ key, action: 'detect' }, signal)
      setCurrent((v) => (v ? { ...v, detection } : v))
      setCanImport(detection.orcaFiles.includes('.orca/runtime.json'))
      setNotice('Declarações relidas. Nenhum script executado.')
    })
  }
  function inspect(action: 'diff' | 'import') {
    void task(async (signal) => {
      const p = await invoke<Review>({ action, key, ...(action === 'diff' ? { input: draft } : {}) }, signal)
      setReview({ ...p, source: action })
      setDraft(p.value.config)
      choose(p.value.config.recipes[0]?.id ?? '')
    })
  }
  function commit() {
    if (!review) return
    void task(async (signal) => {
      const done = await invoke<{ changed: boolean }>(
        {
          key,
          action: review.source === 'import' ? 'import' : 'apply',
          ...(review.source === 'diff' ? { input: review.value.config } : {}),
          options: { expected: review.revision, confirm: review.confirm },
        },
        signal,
      )
      await catalog(signal, project?.root)
      setReview(undefined)
      setTab('start')
      setNotice(done.changed ? 'Receitas aprovadas na configuração privada.' : 'Configuração já atualizada.')
    })
  }
  function preview(restart?: Run) {
    void task(async (signal) => {
      const answer = await invoke<Result>(
        {
          key,
          action: 'plan',
          options: {
            recipe: restart?.recipe ?? recipe,
            ...(port && !restart ? { port: Number(port) } : {}),
            ...(restart ? { runId: restart.id } : {}),
          },
        },
        signal,
      )
      setPlan(answer.plan)
    })
  }
  function start() {
    if (!plan) return
    void task(async (signal) => {
      const answer = await invoke<Result>(
        {
          action: plan.restartId ? 'restart' : 'start',
          key,
          options: {
            request: plan.request,
            recipe: plan.recipe,
            confirm: plan.confirm,
            ...(plan.restartId ? { runId: plan.restartId } : {}),
          },
        },
        signal,
      )
      setPlan(undefined)
      setTab('runs')
      setLogs(undefined)
      setRun(answer.run?.id)
      setNotice(answer.replay ? 'Operação já registrada.' : 'Partida confirmada pelo supervisor.')
      await bridge.update(true)
    })
  }
  function runAction(r: Run, action: 'stop' | 'logs') {
    void task(async (signal) => {
      const res = await invoke<Result>({ key, action, options: { runId: r.id } }, signal)
      if (action === 'logs') setLogs(res.logs ?? [])
      else {
        setNotice('Parada confirmada.')
        await bridge.update(true)
      }
    })
  }
  function recover(r: Run) {
    void task(async (signal) => {
      const answer = await invoke<Result>(
        {
          key,
          action: 'recover',
          options: { runId: r.id, ...(recovery?.runId === r.id ? { confirm: recovery.confirm } : {}) },
        },
        signal,
      )
      if (answer.recovery?.released) {
        setRecovery(undefined)
        await bridge.update(true)
        setNotice('Reconciliação confirmada. Os volumes foram preservados.')
      } else setRecovery(answer.recovery)
    })
  }
  function makeTree() {
    void task(async (signal) => {
      const result = await invoke<{ path: string; confirm: string; created?: boolean }>(
        { action: 'worktree', key, options: { branch, source, ...(tree ? { confirm: tree.confirm } : {}) } },
        signal,
      )
      if (!result.created) {
        setTree(result)
        return
      }
      setFilter('')
      setTree(undefined)
      setTab('config')
      await catalog(signal, result.path)
      setNotice('Checkout criado. Confira dependências e receitas.')
    })
  }
  function sync() {
    void task(async (signal) => {
      const result = await invoke<{ updated: number; total: number; skipped: number }>(
        { action: 'sync' },
        signal,
      )
      reset()
      await catalog(signal, project?.root)
      setNotice(
        result.total + ' raízes · ' + result.updated + ' atualizadas · ' + result.skipped + ' fora do escopo',
      )
    })
  }
  return {
    data,
    tab,
    projects,
    key,
    filter,
    setFilter: (v: string) => {
      setFilter(v)
      if (v !== filter) setPlan(undefined)
    },
    current,
    draft,
    canImport,
    recipe,
    choose,
    port,
    setPort,
    runId,
    setRun,
    logs,
    review,
    plan,
    setPlan,
    busy,
    error,
    notice,
    branch,
    setBranch,
    source,
    setSource,
    branches,
    tree,
    setTree,
    project,
    selected,
    runs,
    run,
    modified,
    reset,
    changeProject,
    changeTab,
    edit,
    replaceDraft,
    readDeclarations,
    inspect,
    commit,
    preview,
    start,
    runAction,
    recovery,
    recover,
    makeTree,
    sync,
  }
}
export type Manager = ReturnType<typeof useManager>

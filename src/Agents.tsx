import { useState } from 'react'
import { useStore } from 'zustand'
import {
  FileCode2,
  FileText,
  ScanLine,
  FolderGit2,
  Check,
  CheckCircle2,
  Copy,
  Play,
  GitBranch,
  Bot,
  RotateCcw,
  TriangleAlert,
  Diff,
  Settings2,
  LockKeyhole,
} from 'lucide-react'
import { bridge, preflight } from './bridge'
import {
  configs,
  filesFor,
  promptFor,
  proposal,
  recipeOptions,
  saveConfig,
  toStart,
  type Plan,
} from './agent-config'
import { type Controls } from './shared'
import { Badge, IconButton, copyText, toast } from './ui'
import { type Worktree } from './model'
import './agents.css'

type Step = 'Configurar' | 'Revisar arquivos' | 'Executar'
export function Agents({ c, root, setRoot }: { c: Controls; root: string; setRoot: (id: string) => void }) {
  const w = c.s.worktrees.find((w) => w.id === root) || c.s.worktrees[0]
  const saved = useStore(configs)
  return (
    <div className="agent-view">
      <div className="agent-root">
        <label>
          <span className="row">
            <FolderGit2 />
            Raiz do projeto
          </span>
          <select value={w.id} onChange={(e) => setRoot(e.target.value)}>
            {c.s.worktrees.map((o) => (
              <option key={o.id} value={o.id}>
                {o.project} / {o.branch || o.repo}
                {saved[o.id] ? ' · configurado' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="agent-path">
          <div className="row">
            <GitBranch />
            {w.commit || 'Pasta sem Git'}
            {saved[w.id] && <Badge tone="green">Revisão {saved[w.id].revision}</Badge>}
          </div>
          <span className="mono">{w.path}</span>
        </div>
      </div>
      <PlanEditor key={w.id} c={c} w={w} />
    </div>
  )
}
function PlanEditor({ c, w }: { c: Controls; w: Worktree }) {
  const s = c.s
  const existing = useStore(configs)[w.id]
  const recipes = recipeOptions(s, w)
  const [draft, set] = useState<Plan>(() => existing?.plan || proposal(s, w))
  const [stage, step] = useState<Step>(existing ? 'Executar' : 'Configurar')
  const [rev, setRev] = useState(existing?.revision ?? 0)
  const [file, setFile] = useState('.orca/runtime.json')
  const [inspected, mark] = useState(false)
  const [compare, setCompare] = useState(true)
  const [picked, pick] = useState(draft.primary)
  const gone = s.scenario === 'Diretório removido' && w.id === 'main'
  const selected = recipes.filter((r) => draft.recipes.includes(r.id))
  const content: Record<string, string> = filesFor(w, draft, recipes)
  const prompt = promptFor(w, content)
  const changed = Object.entries(content).some(([name, value]) => existing?.files[name] !== value)
  const persisted = existing?.plan
  const recipe = recipes.find((r) => r.id === picked) ?? recipes[0]
  const intent = toStart(
    w,
    persisted ?? draft,
    recipe,
    bridge
      .listPorts()
      .filter((p) => p.protocol === 'TCP')
      .map((x) => x.port),
  )
  const issues = Object.values(preflight(s, intent))
  const proof = Array.from(
    new Set([...recipes.map((r) => r.source), ...(w.branch ? ['compose.yaml'] : []), 'AGENTS.md']),
  )
  const before = existing?.files[file] ?? ''
  const prior = before.split('\n')
  const after = content[file].split('\n')
  const diff = [
    ...prior.filter((line) => line && !after.includes(line)).map((line) => '- ' + line),
    ...after.map((line) => (prior.includes(line) && before ? '  ' + line : '+ ' + line)),
  ]
  const valid = draft.recipes.length > 0
  const remote = draft.env === 'Develop remoto'
  function toggle(id: string) {
    const selected = new Set(draft.recipes)
    if (selected.has(id)) {
      selected.delete(id)
      if (id === 'api') selected.delete('web')
    } else {
      selected.add(id)
      if (id === 'web') selected.add('api')
    }
    set({
      ...draft,
      recipes: [...selected],
      primary: selected.has(draft.primary) ? draft.primary : [...selected][0] || '',
    })
  }
  function review() {
    step('Revisar arquivos')
    setFile('.orca/runtime.json')
    bridge.record(
      'IA · Proposta de configuração para ' +
        w.repo +
        ' · ' +
        selected.length +
        ' receitas. Aguardando revisão.',
    )
  }
  function apply() {
    if (changed && !saveConfig(w, draft, recipes, rev)) {
      toast('A raiz mudou. Reabra a configuração antes de aplicar.', 'error')
      return
    }
    if (changed) {
      setRev(rev + 1)
      bridge.record(
        'IA · ' +
          w.path +
          ' · revisão ' +
          (rev + 1) +
          ' aplicada em memória. .orca/runtime.json e bloco de AGENTS.md. Nenhum serviço iniciado.',
        undefined,
        'success',
      )
      toast('Configuração aplicada ao checkout simulado.')
    }
    pick(draft.primary)
    step('Executar')
  }
  function scan() {
    mark(true)
    bridge.record('IA · Raiz analisada · ' + w.path + ' · ' + proof.join(', ') + '.')
    toast(recipes.length + ' receitas identificadas na raiz simulada.')
  }
  function run() {
    const result = bridge.startRecipe(intent)
    if (!result.ok || !result.id) {
      toast(result.error || 'Não foi possível iniciar.', 'error')
      return
    }
    bridge.record(
      'IA · Receita ' + recipe.id + ' · configuração revisada v' + rev + ' · ' + w.repo,
      result.id,
      'success',
    )
    c.openRun(result.id, 'Logs')
  }
  return (
    <div className="agent-editor">
      <div className="agent-steps row">
        {(['Configurar', 'Revisar arquivos', 'Executar'] as Step[]).map((name, i) => (
          <button
            key={name}
            aria-current={stage === name ? 'step' : undefined}
            disabled={gone || (i === 1 && !valid) || (i === 2 && (!existing || changed))}
            title={
              i === 2
                ? 'Aplique a configuração revisada antes de executar.'
                : !valid
                  ? 'Selecione pelo menos uma receita.'
                  : name
            }
            onClick={() => (i === 1 ? review() : step(name))}
          >
            {i === 0 ? <Settings2 /> : i === 1 ? <Diff /> : <Bot />}
            {name}
          </button>
        ))}
      </div>
      {gone ? (
        <p className="notice error">Diretório removido. Escolha outra raiz na lista acima.</p>
      ) : stage === 'Configurar' ? (
        <>
          <div className="agent-opts">
            <div className="row between flex-wrap">
              <h2>Receitas detectadas</h2>
              <button className="btn small" onClick={scan}>
                <ScanLine />
                Analisar raiz
              </button>
            </div>
            <div className="agent-files">
              {proof.map((p) => (
                <span key={p}>
                  <FileCode2 />
                  {p}
                </span>
              ))}
              {inspected && <Badge tone="green">Análise concluída</Badge>}
            </div>
            <div className="agent-group">
              {recipes.map((r) => (
                <label key={r.id} className="agent-recipe">
                  <input
                    type="checkbox"
                    checked={draft.recipes.includes(r.id)}
                    onChange={() => toggle(r.id)}
                  />
                  <strong>{r.name}</strong>
                  <span>{r.command}</span>
                  <span>
                    {r.runtime} {r.version}
                  </span>
                  <span className="mono">{r.port ? ':' + r.port : 'Sem porta'}</span>
                </label>
              ))}
            </div>
            {recipes.some((r) => r.id === 'web') && (
              <p className="agent-note">A seleção da web inclui a API de que ela depende.</p>
            )}
            <div className="agent-fields">
              <label>
                Receita padrão
                <select value={draft.primary} onChange={(e) => set({ ...draft, primary: e.target.value })}>
                  {selected.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Ambiente
                <select
                  value={draft.env}
                  onChange={(e) => {
                    const v = e.target.value as Plan['env']
                    const cloud = v === 'Develop remoto'
                    set({
                      ...draft,
                      env: v,
                      db: cloud ? 'remote' : v === 'Teste' ? 'test' : w.branch ? 'stack' : 'none',
                      aws: cloud ? 'dev' : undefined,
                      database: cloud ? 'db' : undefined,
                    })
                  }}
                >
                  <option>Local</option>
                  <option>Teste</option>
                  <option>Develop remoto</option>
                </select>
              </label>
              <label>
                Banco
                <select
                  value={draft.db}
                  onChange={(e) => set({ ...draft, db: e.target.value as Plan['db'] })}
                >
                  {remote ? (
                    <option value="remote">Remoto via túnel</option>
                  ) : (
                    <>
                      <option value="stack">Stack OrbStack</option>
                      <option value="local">Local existente</option>
                      <option value="test">Teste isolado</option>
                      <option value="none">Sem banco</option>
                    </>
                  )}
                </select>
              </label>
              {remote && (
                <>
                  <label>
                    Perfil AWS
                    <select value={draft.aws} onChange={(e) => set({ ...draft, aws: e.target.value })}>
                      {s.profiles
                        .filter((p) => p.scope !== 'Banco')
                        .map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                            {p.id === 'full' ? ' · completo' : ''}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Perfil do banco
                    <select
                      value={draft.database}
                      onChange={(e) => set({ ...draft, database: e.target.value })}
                    >
                      {s.profiles
                        .filter((p) => p.scope !== 'AWS')
                        .map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
            </div>
            {!valid && <p className="notice warn">Selecione uma receita para revisar os arquivos.</p>}
            <p className="row agent-note">
              <LockKeyhole />
              Apenas referências de perfil entram na configuração. Os arquivos existentes e as execuções
              ativas são preservados.
            </p>
          </div>
          <div className="agent-actions">
            <button
              className="btn ghost"
              onClick={() => {
                set(existing?.plan || proposal(s, w))
                mark(false)
                toast('Seleção restaurada.')
              }}
            >
              <RotateCcw />
              Restaurar
            </button>
            <button
              className="btn primary"
              disabled={!valid}
              title={!valid ? 'Selecione uma receita.' : undefined}
              onClick={review}
            >
              Revisar arquivos
            </button>
          </div>
        </>
      ) : stage === 'Revisar arquivos' ? (
        <>
          <div className="agent-opts">
            <div className="row between flex-wrap">
              <h2>Proposta para a raiz</h2>
              <Badge tone={changed ? 'amber' : 'green'}>
                {changed ? 'Alterações pendentes' : 'Sem alterações'}
              </Badge>
            </div>
            <div className="agent-files-nav">
              {Object.keys(content).map((f, i) => (
                <button key={f} className={file === f ? 'current' : ''} onClick={() => setFile(f)}>
                  {i ? <FileText /> : <FileCode2 />}
                  {f}
                </button>
              ))}
              <label className="row">
                <input type="checkbox" checked={compare} onChange={() => setCompare(!compare)} />
                Diferenças
              </label>
              <IconButton
                label="Copiar arquivo"
                onClick={() => copyText(content[file], 'Conteúdo do arquivo copiado.')}
              >
                <Copy />
              </IconButton>
            </div>
            <pre className="agent-code">
              {compare
                ? diff.map((l, i) => (
                    <span
                      key={i}
                      className={l.startsWith('+') ? 'ag-add' : l.startsWith('-') ? 'ag-del' : ''}
                    >
                      {l + '\n'}
                    </span>
                  ))
                : content[file]}
            </pre>
            <p className="agent-note">
              {file === 'AGENTS.md'
                ? 'Somente a seção Runtime do arquivo será atualizada.'
                : 'Formato proposto para este plugin. Caminhos relativos à raiz do checkout.'}{' '}
              A aplicação é simulada em memória.
            </p>
          </div>
          <div className="agent-actions">
            <button className="btn ghost" onClick={() => step('Configurar')}>
              Voltar
            </button>
            <button className="btn" onClick={() => copyText(prompt, 'Prompt de configuração copiado.')}>
              <Copy />
              Copiar prompt
            </button>
            <button className="btn primary" onClick={apply}>
              <Check />
              {changed ? 'Aplicar configuração' : 'Continuar'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="agent-opts">
            <div className="row between flex-wrap">
              <h2 className="row">
                <CheckCircle2 style={{ color: 'var(--green)' }} />
                Raiz configurada
              </h2>
              <button className="btn small" onClick={() => step('Configurar')}>
                Editar configuração
              </button>
            </div>
            <p className="agent-note">
              A IA usa a receita revisada e recebe o ID da execução. A mesma verificação de portas,
              dependências e prazos vale para o painel e para o agente.
            </p>
            <label>
              Receita para esta tarefa
              <select value={picked} onChange={(e) => pick(e.target.value)}>
                {selected.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="agent-files-nav">
              <strong className="row">
                <Bot />
                Solicitação do agente
              </strong>
              <IconButton
                label="Copiar solicitação"
                onClick={() =>
                  copyText(
                    JSON.stringify({ operation: 'startRecipe', input: intent }, null, 2),
                    'Solicitação copiada.',
                  )
                }
              >
                <Copy />
              </IconButton>
            </div>
            <pre className="agent-code">
              {JSON.stringify({ operation: 'startRecipe', input: intent }, null, 2)}
            </pre>
            {!!issues.length && (
              <div className="notice warn">
                <TriangleAlert />
                {issues.join(' ')}
              </div>
            )}
            {!issues.length && (
              <p className="agent-note row">
                <CheckCircle2 style={{ color: 'var(--green)' }} />
                {intent.port ? 'Porta ' + intent.port + ' disponível' : 'Execução sem porta TCP'} ·
                Verificações concluídas
              </p>
            )}
          </div>
          <div className="agent-actions">
            <button className="btn" onClick={() => c.launch(intent)}>
              Abrir no assistente
            </button>
            <button className="btn primary" onClick={run} disabled={!!issues.length} title={issues[0]}>
              <Play />
              Iniciar pela IA
            </button>
          </div>
        </>
      )}
    </div>
  )
}

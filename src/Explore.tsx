import { useState } from 'react'
import {
  Bot,
  ChevronDown,
  CircleAlert,
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  LayoutGrid,
  Link2,
  ListCollapse,
  ListTree,
  Play,
  Undo2,
} from 'lucide-react'
import { bridge } from './bridge'
import { repoRecipes } from './Launch'
import { alive, type Run, type Worktree } from './model'
import { Disclosure, duration, Empty, matches, RuntimeIcon, type Controls } from './shared'
import { Badge, IconButton, Item, Pop, toast } from './ui'
import './explore.css'

type View = { c: Controls; query: string }
type TreeView = View & { showTree: (worktree: string) => void }

const count = (value: number, one: string, many = one + 's') => value + ' ' + (value === 1 ? one : many)
const branchName = (w: Worktree) => w.branch || w.repo
const describeRun = (r: Run) =>
  [
    r.name,
    r.state,
    r.command,
    r.runtime,
    r.port,
    r.env,
    r.origin,
    r.path,
    r.id,
    ...r.processes.flatMap((p) => [p.name, p.pid, p.ppid]),
  ].join(' ')

function Checkout({ c, work, runs, showTree }: Omit<TreeView, 'query'> & { work: Worktree; runs: Run[] }) {
  const recipes = repoRecipes(c.s, work)
  const branch = branchName(work)
  const missing = work.id === 'main' && c.s.scenario === 'Diretório removido'
  return (
    <div className="ex-entry">
      <div className="ex-checkout">
        <button
          className="ex-branch"
          title={'Abrir ' + branch + ' na visão geral'}
          onClick={() => showTree(work.id)}
        >
          {work.branch ? <GitBranch /> : <Folder />}
          {branch}
        </button>
        {work.commit ? (
          <span className="ex-commit muted">
            <GitCommitHorizontal />
            {work.commit}
          </span>
        ) : (
          <Badge>Sem Git</Badge>
        )}
        {missing && <Badge tone="red">Pasta removida</Badge>}
        <div className="ex-path mono muted">{work.path}</div>
      </div>
      <div className="ex-services">
        {runs.length === 0 ? (
          <span className="muted">Sem execuções</span>
        ) : (
          runs.map((r) => (
            <button
              key={r.id}
              className="ex-service"
              onClick={() => c.openRun(r.id)}
              title={
                r.name + ' · ' + r.state + ' · ' + r.env + ' · ' + (r.managed ? 'Gerenciada' : 'Observada')
              }
              aria-label={'Abrir ' + r.name + ' · ' + r.state + (r.port ? ' · porta ' + r.port : '')}
            >
              <i data-state={r.state} />
              {r.name.replace(work.project + ' ', '')}
              {r.port && alive(r) && <span className="mono">:{r.port}</span>}
              {!r.managed && <Eye />}
            </button>
          ))
        )}
      </div>
      <div className="ex-actions">
        <IconButton label={'Configurar com IA na raiz de ' + branch} onClick={() => c.agent(work.id)}>
          <Bot />
        </IconButton>
        <IconButton label={'Visão geral de ' + branch} onClick={() => showTree(work.id)}>
          <LayoutGrid />
        </IconButton>
        <Pop
          width={295}
          trigger={
            <button className="btn small" aria-label={'Executar receita em ' + branch}>
              <Play />
              Executar
              <ChevronDown />
            </button>
          }
        >
          <div className="menu-head ex-menu">
            {work.project} · {branch}
          </div>
          {recipes.map((r) => (
            <Item key={r.id} onClick={() => c.launch({ worktree: work.id, recipe: r.id })}>
              <Play />
              <span className="ex-menu">
                {r.name}
                <small>
                  {r.command} · {r.source}
                </small>
              </span>
            </Item>
          ))}
          {work.branch && (
            <>
              <hr />
              <Item onClick={() => c.launch({ worktree: work.id, branch: '' })}>
                <GitFork />
                Criar worktree
              </Item>
            </>
          )}
        </Pop>
      </div>
    </div>
  )
}

export function Projects({ c, query, showTree }: TreeView) {
  const { s } = c
  const [collapsed, setCollapsed] = useState<string[]>([])
  const trees = s.worktrees
    .map((work) => ({ work, runs: s.runs.filter((r) => r.worktree === work.id) }))
    .filter(({ work: w, runs }) =>
      matches(
        query,
        w.project,
        w.repo,
        w.path,
        w.branch,
        w.commit,
        w.branch ? 'git worktree' : 'pasta sem git',
        ...runs.map(describeRun),
        ...repoRecipes(s, w).map((r) => r.name + ' ' + r.command + ' ' + r.source),
      ),
    )
  const projects = [...new Set(trees.map((t) => t.work.project))]
  const worktreeCount = trees.filter((t) => t.work.branch).length
  const allClosed = projects.every((p) => collapsed.includes(p))
  if (trees.length === 0) return <Empty message="Busque por projeto, caminho, branch, commit ou receita." />
  return (
    <div className="ex-root">
      <div className="ex-toolbar">
        <span className="muted">
          {count(projects.length, 'projeto')} · {count(worktreeCount, 'worktree')}
          {trees.length > worktreeCount &&
            ' · ' + count(trees.length - worktreeCount, 'pasta sem Git', 'pastas sem Git')}
        </span>
        <button className="btn small ghost" onClick={() => setCollapsed(allClosed ? [] : projects)}>
          {allClosed ? <ListTree /> : <ListCollapse />}
          {allClosed ? 'Expandir' : 'Recolher'} tudo
        </button>
      </div>
      <div className="ex-list">
        {projects.map((project) => {
          const entries = trees.filter((t) => t.work.project === project)
          const repos = [...new Set(entries.map((t) => t.work.repo))]
          const active = entries.flatMap((t) => t.runs).filter(alive).length
          const opened = !collapsed.includes(project)
          const source = entries.find((t) => t.work.branch)
          const recipes = new Set(entries.flatMap((t) => repoRecipes(s, t.work).map((r) => r.id)))
          return (
            <section className="ex-project" key={project}>
              <div className="ex-project-head">
                <button
                  className="ex-toggle"
                  aria-expanded={opened}
                  onClick={() =>
                    setCollapsed((last) => (opened ? [...last, project] : last.filter((p) => p !== project)))
                  }
                >
                  <Disclosure open={opened} />
                  <FolderGit2 />
                  <strong>{project}</strong>
                  <span className="ex-count">
                    {active} em execução · {count(recipes.size, 'receita')}
                  </span>
                </button>
                {source && (
                  <button
                    type="button"
                    className="ex-new btn ghost small"
                    onClick={() => c.launch({ worktree: source.work.id, branch: '' })}
                    aria-label={'Criar worktree em ' + project}
                  >
                    <GitFork />
                    <span>Novo worktree</span>
                  </button>
                )}
              </div>
              {opened &&
                repos.map((repo) => {
                  const items = entries.filter((t) => t.work.repo === repo)
                  const isRepo = !!items[0].work.branch
                  return (
                    <div className="ex-repo" key={repo}>
                      <div className="ex-repo-head">
                        <Folder />
                        {isRepo ? 'Repositório' : 'Pasta'} · {repo}
                        {isRepo && <span className="muted">{count(items.length, 'worktree')}</span>}
                      </div>
                      {items.map(({ work, runs }) => (
                        <Checkout key={work.id} c={c} work={work} runs={runs} showTree={showTree} />
                      ))}
                    </div>
                  )
                })}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function UnassignedRow({ c, r }: { c: Controls; r: Run }) {
  const suggestion = c.s.worktrees.find((w) => w.id === r.suggestion)
  const parent = r.origin === 'IA' ? 'Agente' : 'Terminal'
  const p = r.processes[0]
  const high = r.confidence === 'Alta'
  function toggleIgnored() {
    bridge.ignore(r.id, !r.ignored)
    toast(
      r.ignored
        ? 'Processo restaurado em Pendentes.'
        : 'Processo movido para Ignorados. Ele continua em execução.',
    )
  }
  return (
    <div className={'ex-process' + (r.tool ? ' ex-tool' : '')}>
      <div className="ex-runtime">
        <button className="ex-name" onClick={() => c.openRun(r.id)} title={'Detalhes de ' + r.name}>
          <RuntimeIcon r={r} />
          <strong>{r.name}</strong>
        </button>
        <div className="ex-sub">
          {p?.name ?? r.runtime} · <span className="mono">PID {p?.pid ?? '—'}</span> ·{' '}
          {duration(c.s.now - r.started)}
        </div>
        <div className="ex-sub">
          Pai · {parent} <span className="mono">{p?.ppid ?? '—'}</span>
        </div>
      </div>
      <div className="ex-source">
        <div className="ex-source-head">
          {r.port ? (
            <button className="ex-port mono" onClick={() => c.preview(r)} title="Abrir endpoint simulado">
              :{r.port}
            </button>
          ) : (
            <span className="muted">Sem porta</span>
          )}
          {r.ignored ? <Badge>Ignorado</Badge> : <span className="muted">{r.command}</span>}
        </div>
        <div className="ex-sub mono">{r.path || 'Caminho indisponível'}</div>
      </div>
      <div className="ex-suggestion">
        {r.tool ? (
          <>
            <span>
              {r.runtime} {r.version}
            </span>
            <div className="ex-sub">
              CPU {r.cpu.toLocaleString('pt-BR')}% · {r.memory} MB
            </div>
          </>
        ) : suggestion ? (
          <>
            <span>
              {suggestion.project} · {branchName(suggestion)}
            </span>
            <div className="ex-confidence">
              <Badge tone={high ? 'green' : 'amber'}>{high ? 'Alta' : 'Baixa'} confiança</Badge>
              <span className="ex-sub">{high ? 'Pasta do worktree' : 'Indício pelo script'}</span>
            </div>
          </>
        ) : (
          <span className="muted">Sem sugestão</span>
        )}
      </div>
      <div className="ex-actions">
        <IconButton label="Ver detalhes" onClick={() => c.openRun(r.id)}>
          <Eye />
        </IconButton>
        {!r.tool && (
          <>
            <IconButton
              label={r.ignored ? 'Restaurar nas listas de atenção' : 'Ignorar nas listas de atenção'}
              onClick={toggleIgnored}
            >
              {r.ignored ? <Undo2 /> : <EyeOff />}
            </IconButton>
            <button className="btn small" title="Vincular a projeto ou worktree" onClick={() => c.link(r)}>
              <Link2 />
              Vincular
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export function Inbox({ c, query }: View) {
  const [filter, setFilter] = useState('Pendentes')
  const [toolsOpen, setToolsOpen] = useState(false)
  const rows = c.s.runs.filter(
    (r) =>
      !r.worktree &&
      matches(
        query,
        describeRun(r),
        r.port ? ':' + r.port : 'sem porta',
        r.tool ? 'ferramentas infraestrutura IA' : r.ignored ? 'ignorado' : 'pendente',
        r.suggestion,
        r.confidence,
        c.s.worktrees.find((w) => w.id === r.suggestion)?.project,
      ),
  )
  const tools = rows.filter((r) => r.tool)
  const unassigned = rows.filter((r) => !r.tool)
  const pending = unassigned.filter((r) => !r.ignored)
  const ignored = unassigned.filter((r) => r.ignored)
  const lists: Record<string, Run[]> = { Pendentes: pending, Ignorados: ignored, Todos: unassigned }
  const selected = lists[filter]
  const hasTools = tools.length > 0 && filter !== 'Ignorados'
  return (
    <div className="ex-root">
      <div className="ex-toolbar">
        <div className="ex-filters" role="group" aria-label="Filtrar processos sem vínculo">
          {Object.entries(lists).map(([title, items]) => (
            <button aria-pressed={filter === title} key={title} onClick={() => setFilter(title)}>
              {title}
              <span>{items.length}</span>
            </button>
          ))}
        </div>
        <span className="ex-hint">
          <Eye />
          Somente observação
        </span>
      </div>
      <div className="ex-list">
        {selected.length > 0 ? (
          <div className="ex-process ex-columns">
            <span>Processo</span>
            <span>Porta e diretório</span>
            <span>Sugestão de vínculo</span>
            <span>Ações</span>
          </div>
        ) : (
          <Empty
            title={
              query
                ? 'Nenhum resultado'
                : filter === 'Ignorados'
                  ? 'Nenhum processo ignorado'
                  : 'Nenhum processo pendente'
            }
            message={
              query
                ? 'Revise a busca ou selecione outro filtro.'
                : filter === 'Ignorados'
                  ? 'Os itens ignorados continuam ativos e podem ser restaurados.'
                  : 'Novos processos externos aparecerão aqui.'
            }
          />
        )}
        {selected.map((r) => (
          <UnassignedRow key={r.id} c={c} r={r} />
        ))}
        {hasTools && (
          <>
            <button
              className="ex-toolset"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((open) => !open)}
            >
              <Disclosure open={toolsOpen} />
              <Bot />
              <strong>Infraestrutura de IA</strong>
              <span className="ex-count">
                {count(tools.length, 'processo')} · {tools.reduce((sum, r) => sum + r.memory, 0)} MB
              </span>
            </button>
            {toolsOpen && tools.map((r) => <UnassignedRow key={r.id} c={c} r={r} />)}
          </>
        )}
      </div>
      <div className="ex-footnote">
        <CircleAlert />
        <span>
          Vincular mantém o processo no diretório de origem, com as mesmas credenciais e sob controle externo.
        </span>
      </div>
    </div>
  )
}

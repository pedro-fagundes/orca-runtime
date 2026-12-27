import {
  Box,
  TerminalSquare,
  LayoutGrid,
  FolderGit2,
  Unplug,
  Network,
  Cable,
  KeyRound,
  History,
  Bot,
  Search,
  X,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import type { Page, Run, LaunchSeed, Scenario, Result, Snapshot } from './model'
import { toast } from './ui'
import { useState, useEffect } from 'react'

export const pages: Record<Page, typeof Box> = {
  'Visão geral': LayoutGrid,
  Projetos: FolderGit2,
  'Sem vínculo': Unplug,
  Portas: Network,
  Containers: Box,
  Túneis: Cable,
  Credenciais: KeyRound,
  Eventos: History,
  'Agentes de IA': Bot,
}
export const scenarios: Scenario[] = [
  'Dia normal',
  'Acessos separados',
  'Configuração por IA',
  'Porta ocupada',
  'Credencial expirando',
  'Credencial expirada',
  'Docker indisponível',
  'Processo sem vínculo',
  'Falha ao parar',
  'Divergência de porta',
  'PID reutilizado',
  'Diretório removido',
  'Runtime ausente',
  'Carga elevada',
  'Destino inacessível',
]
export type Controls = {
  s: Snapshot
  openRun: (id: string, tab?: string) => void
  go: (p: Page) => void
  launch: (seed: LaunchSeed) => void
  agent: (worktree: string) => void
  renew: (id: string) => void
  impact: (r: Run) => void
  link: (run: Run) => void
  preview: (run: Run) => void
  action: (r: Run, op: 'restart' | 'stop' | 'takeover' | 'source' | 'tree') => void
}
export const normalize = (v: string) =>
  v
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
export function matches(q: string, ...part: unknown[]) {
  const s = normalize(part.join(' '))
  return normalize(q.trim())
    .split(/\s+/)
    .every((w) => s.includes(w))
}
export function duration(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60000))
  return m > 59
    ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
    : m
      ? m + ' min'
      : Math.max(0, Math.floor(ms / 1000)) + ' s'
}
export function usePref<T>(key: string, def: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [v, set] = useState<T>(() => {
    try {
      const stored = localStorage.getItem('orca.demo.' + key)
      return stored ? JSON.parse(stored) : def
    } catch {
      return def
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('orca.demo.' + key, JSON.stringify(v))
    } catch {}
  }, [v, key])
  return [v, set]
}
export function check(result: Result, label?: string) {
  if (!result.ok) toast(result.error || 'Ação indisponível. Confira os eventos.', 'error')
  else if (label) toast(label)
  return result.ok
}
export function seedFrom(r: Run): LaunchSeed {
  return {
    replace: r.id,
    worktree: r.worktree,
    profile: r.profile,
    databaseProfile: r.databaseProfile,
    recipe: r.recipe,
    env: r.env,
    port: r.port,
    db: r.db,
  }
}
export function endpoint(r: Run) {
  return 'http://localhost:' + r.port
}
export function SearchField({
  value,
  change,
  placeholder = 'Buscar',
  shortcut = false,
}: {
  value: string
  change: (s: string) => void
  placeholder?: string
  shortcut?: boolean
}) {
  return (
    <div className="search-wrap">
      <Search />
      <input
        type="text"
        aria-label={placeholder}
        data-primary={shortcut || undefined}
        value={value}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            change('')
            e.currentTarget.blur()
            e.stopPropagation()
          }
        }}
      />
      {value ? (
        <button aria-label="Limpar busca" onClick={() => change('')}>
          <X />
        </button>
      ) : shortcut ? (
        <kbd>/</kbd>
      ) : null}
    </div>
  )
}
export function Empty({
  title = 'Nenhum resultado',
  message,
  reset,
}: {
  title?: string
  message?: string
  reset?: () => void
}) {
  return (
    <div className="empty">
      <Search />
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {reset && (
        <button className="btn small" onClick={reset}>
          Limpar filtros
        </button>
      )}
    </div>
  )
}
export function Disclosure({ open }: { open: boolean }) {
  return open ? <ChevronDown /> : <ChevronRight />
}
export function Logo() {
  return (
    <svg aria-hidden="true" className="orca-logo" viewBox="0 0 40 28" fill="currentColor">
      <path d="M1.5 16.3c4.9-5.4 9.8-7 15.3-7.8 1.7-2 2.2-4.6 2-7.4 4.2 1.7 6 5.3 6 9.1 7 2.6 9.1 6.4 12.9 4.7-1.3 3.9-5.9 5.6-9.7 4.8-3.7 4.9-8.7 6-13.1 5.8 1.1-1.4 1.6-2.7 1.6-4.1-5.8.5-12.4-.9-15-5.1Z" />
      <ellipse transform="rotate(-17 12.8 13.6)" cx="12.8" cy="13.6" rx="4.2" ry="1.65" fill="var(--bar)" />
      <path
        d="M3 17.3q9 3.5 17.9-1.5c4.5-2.8 7.4-.5 10.6 1.5-5.6-1-7.9-.8-11.5 2.4-3.5 2.5-12.9 1.8-17-2.4Z"
        fill="var(--bar)"
      />
    </svg>
  )
}
export function RuntimeIcon({ r }: { r: Run }) {
  if (r.tool) return <TerminalSquare className="tech" />
  if (r.name === 'Vite Dev Server')
    return (
      <svg className="tech" viewBox="0 0 24 24" aria-label="Vite">
        <path fill="#9380ff" d="m1 4 10 18q1 2 2 0L23 4l-11 2Z" />
        <path fill="#ffce57" d="M10 2 17 1 14 7 17 6 10 19 12 11 8 12Z" />
      </svg>
    )
  if (r.recipe === 'web')
    return (
      <svg className="tech" viewBox="-12 -12 24 24" fill="none" stroke="#61cbed" aria-label="React">
        <circle r="1.9" fill="#61cbed" stroke="none" />
        {[0, 60, 120].map((a) => (
          <ellipse key={a} rx="11" ry="4.25" style={{ strokeWidth: 1.05 }} transform={'rotate(' + a + ')'} />
        ))}
      </svg>
    )
  if (r.runtime === 'Python')
    return (
      <svg className="tech" viewBox="0 0 24 24" aria-label="Python">
        <path
          fill="#509bd7"
          fillRule="evenodd"
          d="M6 7V4Q6 .8 12 .8T18 4v5q0 2.5-3 2.5H9q-4 0-4 4v2H4Q.7 17.5.7 12T4 7.9h8V7ZM9.4 3a1 1 0 1 0 0 2 1 1 0 1 0 0-2"
        />
        <path
          fill="#ffd262"
          fillRule="evenodd"
          transform="rotate(180 12 12)"
          d="M6 7V4Q6 .8 12 .8T18 4v5q0 2.5-3 2.5H9q-4 0-4 4v2H4Q.7 17.5.7 12T4 7.9h8V7ZM9.4 3a1 1 0 1 0 0 2 1 1 0 1 0 0-2"
        />
      </svg>
    )
  return (
    <svg
      className="tech"
      viewBox="0 0 26 28"
      fill="none"
      aria-label="Node.js"
      style={{ color: 'var(--node)' }}
    >
      <path
        stroke="currentColor"
        style={{ strokeWidth: 1.85 }}
        strokeLinejoin="round"
        d="M12 1.7q1-.6 2 0l10 5.8v13L13 27l-4.8-2.8M5.4 22.4 2 20.5v-13L12 1.7"
      />
      <path
        d="M9 10v9q0 4-4 3M19.5 12q-.5-2.7-4-2.6-3.4.2-3.4 2.5c0 3.4 7.6 1.3 7.6 4.7q0 2.6-4 2.6-3.9 0-4.2-2.8"
        stroke="currentColor"
        strokeLinecap="round"
        style={{ strokeWidth: 1.9 }}
      />
    </svg>
  )
}

import { useState, useEffect, type ReactNode, type ButtonHTMLAttributes } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Popover from '@radix-ui/react-popover'
import * as Tooltip from '@radix-ui/react-tooltip'
import { CheckCircle2, Info, AlertCircle, X, LoaderCircle } from 'lucide-react'
import { bridge } from './bridge'
import type { State } from './model'

type Tone = 'green' | 'red' | 'muted' | 'amber' | 'purple' | 'blue'
export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={'badge ' + tone}>{children}</span>
}
export function Status({ state }: { state: State }) {
  const tone =
    state === 'Pronto'
      ? 'green'
      : state === 'Parado'
        ? 'muted'
        : state === 'Observado'
          ? 'blue'
          : state.startsWith('Falh')
            ? 'red'
            : ['Aguardando credencial', 'Degradado'].includes(state)
              ? 'amber'
              : 'purple'
  const pending = ['Preparando', 'Iniciando', 'Parando'].includes(state)
  return (
    <span className={'run-status ' + tone}>
      {pending ? <LoaderCircle className="rotate" /> : <i />}
      {state}
    </span>
  )
}
export function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tip" sideOffset={6}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
export function IconButton({
  label,
  children,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const button = (
    <button type="button" className={'icon-btn ' + className} aria-label={label} {...props}>
      {children}
    </button>
  )
  return (
    <Tip label={label}>
      {props.disabled ? (
        <span tabIndex={0} className="inline-flex">
          {button}
        </span>
      ) : (
        button
      )}
    </Tip>
  )
}
export function Modal({
  title,
  children,
  footer,
  onClose,
  width = 500,
}: {
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
  width?: number | string
}) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content
          className="modal"
          style={{ width }}
          aria-describedby={undefined}
          onOpenAutoFocus={(ev) => {
            if ((ev.target as HTMLElement).querySelector('[autofocus]')) ev.preventDefault()
          }}
        >
          <div className="modal-head row between">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Fechar">
              <X />
            </Dialog.Close>
          </div>
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-footer">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Pop({
  trigger,
  children,
  align = 'end',
  width,
  side = 'bottom',
  open,
  onOpenChange,
}: {
  trigger: ReactNode
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  width?: number
  side?: 'bottom' | 'top' | 'right'
  open?: boolean
  onOpenChange?: (o: boolean) => void
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="pop"
          align={align}
          sideOffset={5}
          style={{ width }}
          collisionPadding={8}
          side={side}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
export function Item({
  children,
  onClick,
  disabled,
  className = '',
  title,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  className?: string
  title?: string
}) {
  return (
    <Popover.Close asChild>
      <button title={title} disabled={disabled} className={'menu-item ' + className} onClick={onClick}>
        {children}
      </button>
    </Popover.Close>
  )
}
type Toast = { message: string; tone: 'success' | 'error' | 'info'; id: number }
export function toast(message: string, tone: Toast['tone'] = 'success') {
  window.dispatchEvent(new CustomEvent('runtime-toast', { detail: { message, tone, id: Date.now() } }))
}
export function ToastView() {
  const [t, set] = useState<Toast>()
  useEffect(() => {
    function handler(e: Event) {
      set((e as CustomEvent).detail)
    }
    window.addEventListener('runtime-toast', handler)
    return () => window.removeEventListener('runtime-toast', handler)
  }, [])
  useEffect(() => {
    if (t) {
      const a = setTimeout(() => set(undefined), t.tone === 'error' ? 5400 : 2900)
      return () => clearTimeout(a)
    }
  }, [t])
  const I = t?.tone === 'error' ? AlertCircle : t?.tone === 'info' ? Info : CheckCircle2
  return (
    <div aria-live="polite">
      {t && (
        <div className={'toast ' + t.tone}>
          <I />
          {t.message}
          <button aria-label="Dispensar aviso" className="icon-btn" onClick={() => set(undefined)}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
export async function copyText(text: string, label: string, runId?: string) {
  try {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const inp = document.createElement('textarea')
      inp.value = text
      inp.style.position = 'fixed'
      inp.style.left = '-200vw'
      ;(document.querySelector('[role=dialog]') || document.body).appendChild(inp)
      inp.select()
      const ok = document.execCommand('copy')
      inp.remove()
      if (!ok) throw Error()
    }
    bridge.record(label, runId)
    toast(label)
  } catch {
    toast('O navegador bloqueou a cópia. Permita o acesso à área de transferência.', 'error')
  }
}

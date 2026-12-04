import { useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import { pushBack } from './backStack'

type SheetProps = PropsWithChildren<{
  open: boolean
  onClose: () => void
  title?: ReactNode
}>

const CLOSE_MS = 260

/**
 * Bottom sheet (drawer): sobe de baixo, fecha tocando fora, com Esc ou arrastando a alça para baixo.
 */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)
  const [dragY, setDragY] = useState(0)
  const start = useRef<number | null>(null)

  useEffect(() => {
    if (open) {
      setMounted(true)
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)))
      return () => cancelAnimationFrame(id)
    }
    setVisible(false)
    const t = window.setTimeout(() => setMounted(false), CLOSE_MS)
    return () => window.clearTimeout(t)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const unBack = pushBack(onClose)
    return () => {
      window.removeEventListener('keydown', onKey)
      unBack()
    }
  }, [open, onClose])

  if (!mounted) return null

  const onPointerDown = (e: React.PointerEvent) => {
    start.current = e.clientY
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (start.current === null) return
    setDragY(Math.max(0, e.clientY - start.current))
  }
  const onPointerUp = () => {
    if (start.current === null) return
    start.current = null
    if (dragY > 90) onClose()
    setDragY(0)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true">
      <button
        aria-label="Fechar"
        onClick={onClose}
        className={`absolute inset-0 bg-slate-900/30 backdrop-blur-[2px] transition-opacity duration-300 ${
          visible ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        className="relative w-full max-w-lg rounded-t-[28px] bg-surface pb-safe shadow-lift"
        style={{
          transform: visible ? `translateY(${dragY}px)` : 'translateY(100%)',
          transition: start.current === null ? `transform ${CLOSE_MS}ms cubic-bezier(.2,.8,.2,1)` : 'none',
        }}
      >
        <div
          className="flex cursor-grab touch-none justify-center pb-2 pt-3"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="h-1.5 w-10 rounded-full bg-slate-200" />
        </div>
        {title && <h2 className="px-6 pb-2 text-lg font-semibold text-ink">{title}</h2>}
        <div className="max-h-[75vh] overflow-y-auto px-6 pb-6">{children}</div>
      </div>
    </div>
  )
}

/** Linha de ação grande para usar dentro do Sheet. */
export function SheetAction({
  icon,
  label,
  tone = 'default',
  onClick,
}: {
  icon: ReactNode
  label: string
  tone?: 'default' | 'danger' | 'primary'
  onClick: () => void
}) {
  const color = tone === 'danger' ? 'text-danger bg-danger-soft' : tone === 'primary' ? 'text-primary bg-primary-soft' : 'text-ink bg-slate-100'
  return (
    <button onClick={onClick} className="press flex w-full items-center gap-4 rounded-2xl px-2 py-3 text-left hover:bg-slate-50">
      <span className={`grid h-11 w-11 place-items-center rounded-full ${color}`}>{icon}</span>
      <span className={`text-base font-medium ${tone === 'danger' ? 'text-danger' : 'text-ink'}`}>{label}</span>
    </button>
  )
}

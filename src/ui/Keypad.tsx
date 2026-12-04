import { useRef } from 'react'
import { tap } from './haptics'
import { playLocalDtmfTone } from '../sip/media/dtmf'

const KEYS: Array<[string, string]> = [
  ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
  ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
  ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
  ['*', ''], ['0', '+'], ['#', ''],
]

/** Teclado numérico. Segurar o 0 digita "+". */
export function Keypad({ onKey, compact = false }: { onKey: (k: string) => void; compact?: boolean }) {
  const hold = useRef<number | null>(null)
  const held = useRef(false)

  const down = (k: string) => {
    held.current = false
    playLocalDtmfTone(k, 120)
    if (k !== '0') return
    hold.current = window.setTimeout(() => {
      held.current = true
      tap(20)
      onKey('+')
    }, 450)
  }
  const up = (k: string) => {
    if (hold.current) window.clearTimeout(hold.current)
    hold.current = null
    if (held.current) return
    tap()
    onKey(k)
  }

  const size = compact ? 'h-16 w-16' : 'h-[76px] w-[76px]'
  return (
    <div className="mx-auto grid w-fit grid-cols-3 gap-x-6 gap-y-3">
      {KEYS.map(([k, sub]) => (
        <button
          key={k}
          type="button"
          onPointerDown={() => down(k)}
          onPointerUp={() => up(k)}
          onPointerLeave={() => hold.current && window.clearTimeout(hold.current)}
          className={`press flex ${size} select-none flex-col items-center justify-center rounded-full bg-surface shadow-soft
            transition-colors active:bg-primary-soft`}
        >
          <span className="text-[28px] font-medium leading-none text-ink">{k}</span>
          <span className="mt-0.5 h-3 text-[10px] font-semibold tracking-[0.18em] text-muted">{sub}</span>
        </button>
      ))}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Delete, Phone } from 'lucide-react'
import { useSip } from '../sip/react/useSip'
import { setCurrentDialNumber } from '../sip/react/useCallHistory'
import { obterContatos, type Contato } from '../services/servicoContatos'
import { AppShell } from '../ui/AppShell'
import { Keypad } from '../ui/Keypad'
import { tap } from '../ui/haptics'
import { friendlyError } from '../ui/errors'

const ALLOWED = /[^0-9+*#a-zA-Z@._-]/g

export default function Discador() {
  const sip = useSip()
  const [params, setParams] = useSearchParams()
  const [value, setValue] = useState('')
  const [contacts, setContacts] = useState<Contato[]>([])
  const [error, setError] = useState<string | null>(null)
  const clearTimer = useRef<number | null>(null)

  useEffect(() => {
    obterContatos().then(setContacts).catch(() => {})
  }, [])

  // ?number=... vindo de Recentes/Contatos
  useEffect(() => {
    const n = params.get('number')
    if (n) {
      setValue(n)
      setParams({}, { replace: true })
    }
  }, [params, setParams])

  const match = useMemo(() => {
    const v = value.trim()
    if (!v) return null
    return contacts.find((c) => c.number === v) ?? null
  }, [contacts, value])

  const busy = sip.snapshot.callStatus !== 'idle'

  async function call() {
    const target = value.trim()
    if (!target || busy) return
    tap(15)
    setError(null)
    setCurrentDialNumber(target)
    try {
      await sip.startCall(target)
      setValue('')
    } catch (e) {
      setError(e instanceof Error ? friendlyError(e.message) : 'Não foi possível ligar')
    }
  }

  const backDown = () => {
    clearTimer.current = window.setTimeout(() => {
      tap(25)
      setValue('')
      clearTimer.current = null
    }, 500)
  }
  const backUp = () => {
    if (clearTimer.current === null) return
    window.clearTimeout(clearTimer.current)
    clearTimer.current = null
    tap()
    setValue((v) => v.slice(0, -1))
  }

  const size = value.length > 14 ? 'text-[26px]' : value.length > 10 ? 'text-[32px]' : 'text-[40px]'

  return (
    <AppShell title="Teclado">
      <div className="flex h-full flex-col">
        <div className="flex flex-1 flex-col items-center justify-end px-6 pb-4">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value.replace(ALLOWED, '').slice(0, 64))}
            onKeyDown={(e) => e.key === 'Enter' && call()}
            inputMode="none"
            placeholder="Digite o número"
            aria-label="Número"
            className={`w-full bg-transparent text-center font-light tracking-wide text-ink caret-primary outline-none transition-all
              placeholder:text-[22px] placeholder:font-normal placeholder:text-muted/60 ${size}`}
          />
          <p className={`h-6 text-sm font-medium transition-opacity ${match || error ? 'opacity-100' : 'opacity-0'} ${error ? 'text-danger' : 'text-primary'}`}>
            {error ?? match?.name ?? ''}
          </p>
          {sip.snapshot.lastError && !busy && !error && (
            <p className="animate-fade-in text-sm text-muted">Última chamada: {friendlyError(sip.snapshot.lastError)}</p>
          )}
        </div>

        <div className="pb-4">
          <Keypad onKey={(k) => setValue((v) => (v + k).slice(0, 64))} />

          <div className="mx-auto mt-5 grid w-fit grid-cols-3 items-center gap-x-6">
            <button
              onClick={() => {
                tap(20)
                setValue('')
                setError(null)
              }}
              aria-label="Limpar número"
              className={`press grid h-[76px] w-[76px] place-items-center rounded-full text-2xl font-semibold text-muted transition-opacity hover:bg-slate-100 ${
                value ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              C
            </button>
            <button
              onClick={call}
              disabled={!value.trim() || busy}
              aria-label="Ligar"
              className="press grid h-[76px] w-[76px] place-items-center rounded-full bg-success text-white shadow-call transition
                hover:brightness-110 disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
            >
              <Phone size={30} fill="currentColor" strokeWidth={0} />
            </button>
            <button
              onPointerDown={backDown}
              onPointerUp={backUp}
              onPointerLeave={() => clearTimer.current && window.clearTimeout(clearTimer.current)}
              aria-label="Apagar (segure para limpar)"
              className={`press grid h-[76px] w-[76px] place-items-center rounded-full text-muted transition-opacity hover:bg-slate-100 ${
                value ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              <Delete size={26} />
            </button>
          </div>
        </div>
      </div>
    </AppShell>
  )
}

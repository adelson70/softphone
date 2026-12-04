import { useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { ArrowRightLeft, Grid3x3, Mic, MicOff, Pause, Play, PhoneOff, UserRoundCheck, Volume2 } from 'lucide-react'
import { useSip } from '../../sip/react/useSip'
import { Avatar } from '../../ui/Avatar'
import { Keypad } from '../../ui/Keypad'
import { Sheet } from '../../ui/Sheet'
import { tap } from '../../ui/haptics'
import { useCaller } from './useCaller'
import { friendlyError } from '../../ui/errors'

function fmt(sec: number) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function Action({ icon, label, active = false, onClick, disabled = false }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="press flex flex-col items-center gap-2 disabled:opacity-40">
      <span
        className={`grid h-16 w-16 place-items-center rounded-full transition-all duration-300 ${
          active ? 'scale-105 bg-primary text-white shadow-lift' : 'bg-surface text-ink shadow-soft'
        }`}
      >
        {icon}
      </span>
      <span className={`text-xs font-medium ${active ? 'text-primary' : 'text-muted'}`}>{label}</span>
    </button>
  )
}

/** Tela de chamada em andamento (discando, tocando ou conectada). Fica por cima das abas. */
export function TelaChamada() {
  const sip = useSip()
  const location = useLocation()
  const caller = useCaller()
  const [dtmfOpen, setDtmfOpen] = useState(false)
  const [dtmf, setDtmf] = useState('')
  const [xferOpen, setXferOpen] = useState(false)
  const [xferTarget, setXferTarget] = useState('')
  const [xferError, setXferError] = useState<string | null>(null)

  const status = sip.snapshot.callStatus
  if (!['dialing', 'ringing', 'established'].includes(status) || location.pathname === '/') return null

  const up = status === 'established'
  const held = !!sip.snapshot.held
  const muted = !!sip.snapshot.muted
  const label = up ? (held ? 'Em espera' : fmt(sip.callDurationSec)) : status === 'ringing' ? 'Tocando…' : 'Chamando…'

  const hangup = () => {
    tap(20)
    void sip.hangup().catch(() => {})
  }

  async function transfer(kind: 'blind' | 'attended') {
    const t = xferTarget.trim()
    if (!t) return
    setXferError(null)
    try {
      if (kind === 'blind') await sip.transferBlind(t)
      else await sip.transferAttended(t)
      setXferOpen(false)
      setXferTarget('')
    } catch (e) {
      setXferError(e instanceof Error ? friendlyError(e.message) : 'Falha na transferência')
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex animate-screen-up flex-col bg-gradient-to-b from-primary-soft via-background to-background pt-safe pb-safe">
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <div className="relative mb-6 grid place-items-center">
          {!up && (
            <>
              <span className="absolute h-28 w-28 animate-ring rounded-full bg-primary/20" />
              <span className="absolute h-28 w-28 animate-ring rounded-full bg-primary/15 [animation-delay:.9s]" />
            </>
          )}
          <Avatar name={caller.name} size={112} className={`relative animate-pop shadow-lift ring-4 ring-white ${held ? 'opacity-60' : ''}`} />
        </div>
        <h2 className="max-w-full truncate text-3xl font-bold text-ink">{caller.name}</h2>
        {caller.showNumber && <p className="mt-1 text-base text-muted">{caller.number}</p>}
        <p
          key={label.length > 6 ? label : 'timer'}
          className={`mt-3 animate-fade-in rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${
            up && !held ? 'bg-success-soft text-success' : held ? 'bg-amber-100 text-warn' : 'bg-primary-soft text-primary'
          }`}
        >
          {label}
        </p>
      </div>

      <div className="mx-auto grid w-full max-w-md animate-slide-up grid-cols-4 gap-2 px-4 pb-10">
        <Action icon={muted ? <MicOff size={24} /> : <Mic size={24} />} label={muted ? 'Sem som' : 'Mudo'} active={muted} onClick={() => sip.toggleMute()} />
        <Action icon={<Grid3x3 size={24} />} label="Teclado" onClick={() => setDtmfOpen(true)} disabled={!up} />
        {sip.isNativeBackend ? (
          <Action icon={held ? <Play size={24} /> : <Pause size={24} />} label={held ? 'Retomar' : 'Espera'} active={held} onClick={() => void sip.toggleHold()} disabled={!up} />
        ) : (
          <Action icon={<Volume2 size={24} />} label="Viva-voz" active={sip.speakerOn} onClick={sip.toggleSpeaker} />
        )}
        <Action icon={<ArrowRightLeft size={24} />} label="Transferir" onClick={() => setXferOpen(true)} disabled={!up} />
      </div>

      <div className="flex justify-center pb-10">
        <button onClick={hangup} aria-label="Desligar" className="press grid h-[76px] w-[76px] place-items-center rounded-full bg-danger text-white shadow-hang">
          <PhoneOff size={30} />
        </button>
      </div>

      <Sheet open={dtmfOpen} onClose={() => setDtmfOpen(false)} title={dtmf ? <span className="tracking-[0.3em]">{dtmf}</span> : 'Teclado'}>
        <div className="pb-2 pt-2">
          <Keypad
            compact
            onKey={(k) => {
              setDtmf((d) => (d + k).slice(-20))
              sip.sendDtmf(k, { playLocal: false })
            }}
          />
        </div>
      </Sheet>

      <Sheet open={xferOpen} onClose={() => setXferOpen(false)} title="Transferir para">
        <input
          className="field mb-3"
          value={xferTarget}
          onChange={(e) => setXferTarget(e.target.value)}
          placeholder="Ramal ou número"
          inputMode="tel"
          enterKeyHint="send"
          onKeyDown={(e) => e.key === 'Enter' && void transfer('blind')}
          autoFocus
        />
        {xferError && <p className="mb-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">{xferError}</p>}
        <div className="grid gap-2">
          <button onClick={() => transfer('blind')} disabled={!xferTarget.trim()} className="btn-primary w-full">
            <ArrowRightLeft size={19} /> Transferir agora
          </button>
          <button onClick={() => transfer('attended')} disabled={!xferTarget.trim()} className="btn-soft w-full">
            <UserRoundCheck size={19} /> Falar antes de transferir
          </button>
        </div>
      </Sheet>
    </div>
  )
}

import { useLocation } from 'react-router-dom'
import { Phone, PhoneOff } from 'lucide-react'
import { useSip } from '../../sip/react/useSip'
import { Avatar } from '../../ui/Avatar'
import { tap } from '../../ui/haptics'
import { useCaller } from './useCaller'

/** Tela cheia de chamada recebida. */
export function IncomingCallOverlay() {
  const sip = useSip()
  const location = useLocation()
  const caller = useCaller()

  if (sip.snapshot.callStatus !== 'incoming' || location.pathname === '/') return null

  const answer = () => {
    tap(20)
    void sip.answer().catch(() => {})
  }
  const reject = () => {
    tap(20)
    void sip.reject().catch(() => {})
  }

  return (
    <div className="fixed inset-0 z-40 flex animate-screen-up flex-col bg-gradient-to-b from-primary-soft via-background to-background pt-safe pb-safe">
      <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
        <p className="mb-10 animate-fade-in text-base font-medium text-primary">Chamada recebida</p>
        <div className="relative mb-8 grid place-items-center">
          <span className="absolute h-32 w-32 animate-ring rounded-full bg-primary/25" />
          <span className="absolute h-32 w-32 animate-ring rounded-full bg-primary/20 [animation-delay:.6s]" />
          <span className="absolute h-32 w-32 animate-ring rounded-full bg-primary/15 [animation-delay:1.2s]" />
          <Avatar name={caller.name} size={128} className="relative animate-pop shadow-lift ring-4 ring-white" />
        </div>
        <h2 className="max-w-full truncate text-3xl font-bold text-ink">{caller.name}</h2>
        {caller.showNumber && <p className="mt-1 text-lg text-muted">{caller.number}</p>}
        {(sip.snapshot.accounts?.length ?? 0) > 1 && sip.snapshot.incoming?.account && (
          <p className="mt-4 rounded-full bg-surface px-3 py-1 text-sm text-muted shadow-soft">
            para <span className="font-semibold text-ink">{sip.snapshot.incoming.account}</span>
          </p>
        )}
      </div>

      <div className="flex items-start justify-around px-10 pb-12">
        <div className="flex flex-col items-center gap-2">
          <button onClick={reject} aria-label="Recusar" className="press grid h-20 w-20 place-items-center rounded-full bg-danger text-white shadow-hang">
            <PhoneOff size={30} />
          </button>
          <span className="text-sm font-medium text-muted">Recusar</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            onClick={answer}
            aria-label="Atender"
            className="press grid h-20 w-20 animate-breathe place-items-center rounded-full bg-success text-white shadow-call"
          >
            <Phone size={30} fill="currentColor" strokeWidth={0} className="animate-wiggle" />
          </button>
          <span className="text-sm font-medium text-muted">Atender</span>
        </div>
      </div>
    </div>
  )
}

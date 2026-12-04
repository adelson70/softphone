import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Grid3x3, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Trash2, UserPlus } from 'lucide-react'
import { useSip } from '../sip/react/useSip'
import { setCurrentDialNumber } from '../sip/react/useCallHistory'
import { excluirEntradaChamada, limparHistoricoChamadas, obterHistoricoChamadas, type EntradaHistoricoChamadas } from '../services/servicoHistorico'
import { adicionarContato, obterContatos, type Contato } from '../services/servicoContatos'
import { AppShell } from '../ui/AppShell'
import { Avatar } from '../ui/Avatar'
import { Sheet, SheetAction } from '../ui/Sheet'
import { tap } from '../ui/haptics'

type Entry = EntradaHistoricoChamadas

function when(ts: number) {
  const d = new Date(ts)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86400000)
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return time
  if (d.toDateString() === yesterday.toDateString()) return `Ontem, ${time}`
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

function duration(sec?: number) {
  if (!sec) return ''
  const m = Math.floor(sec / 60)
  return m ? `${m} min ${sec % 60}s` : `${sec}s`
}

const missed = (e: Entry) => e.direction === 'incoming' && (e.status === 'missed' || e.status === 'rejected')

function StatusIcon({ e }: { e: Entry }) {
  if (missed(e)) return <PhoneMissed size={14} className="text-danger" />
  if (e.direction === 'incoming') return <PhoneIncoming size={14} className="text-success" />
  return <PhoneOutgoing size={14} className={e.status === 'failed' ? 'text-muted' : 'text-primary'} />
}

export default function Historico() {
  const sip = useSip()
  const navigate = useNavigate()
  const [items, setItems] = useState<Entry[]>([])
  const [contacts, setContacts] = useState<Contato[]>([])
  const [filter, setFilter] = useState<'all' | 'missed'>('all')
  const [selected, setSelected] = useState<Entry | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const load = useCallback(() => {
    obterHistoricoChamadas().then((h) => setItems([...h].sort((a, b) => b.startTime - a.startTime))).catch(() => {})
    obterContatos().then(setContacts).catch(() => {})
  }, [])

  useEffect(load, [load])
  // Atualiza ao terminar uma chamada.
  useEffect(() => {
    if (sip.snapshot.callStatus === 'idle') load()
  }, [sip.snapshot.callStatus, load])

  const nameOf = useMemo(() => {
    const map = new Map(contacts.map((c) => [c.number, c.name]))
    return (e: Entry) => map.get(e.number) || e.displayName || e.number
  }, [contacts])

  const list = filter === 'missed' ? items.filter(missed) : items

  async function call(number: string) {
    tap(15)
    setSelected(null)
    setCurrentDialNumber(number)
    await sip.startCall(number).catch(() => {})
  }

  return (
    <AppShell
      title="Recentes"
      action={
        items.length > 0 && (
          <button onClick={() => setConfirmClear(true)} className="press grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-slate-100" aria-label="Limpar histórico">
            <Trash2 size={20} />
          </button>
        )
      }
    >
      <div className="flex h-full flex-col">
        <div className="flex gap-2 px-5 pb-3">
          {(['all', 'missed'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`press rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                filter === f ? 'bg-ink text-white' : 'bg-surface text-muted shadow-soft'
              }`}
            >
              {f === 'all' ? 'Todas' : 'Perdidas'}
            </button>
          ))}
        </div>

        {list.length === 0 ? (
          <div className="flex flex-1 animate-fade-in flex-col items-center justify-center px-10 text-center">
            <span className="mb-4 grid h-20 w-20 place-items-center rounded-full bg-primary-soft text-primary">
              <Clock size={34} />
            </span>
            <p className="text-lg font-semibold text-ink">{filter === 'missed' ? 'Nenhuma chamada perdida' : 'Nenhuma chamada ainda'}</p>
            <p className="mt-1 text-sm text-muted">Suas ligações aparecem aqui.</p>
          </div>
        ) : (
          <ul className="no-scrollbar flex-1 overflow-y-auto px-3 pb-4">
            {list.map((e, i) => (
              <li key={e.id} className="animate-slide-up" style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <div className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors active:bg-slate-100">
                  <button onClick={() => setSelected(e)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <Avatar name={nameOf(e)} />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-base font-semibold ${missed(e) ? 'text-danger' : 'text-ink'}`}>{nameOf(e)}</span>
                      <span className="flex items-center gap-1.5 text-sm text-muted">
                        <StatusIcon e={e} />
                        {when(e.startTime)}
                        {e.duration ? ` · ${duration(e.duration)}` : ''}
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={() => call(e.number)}
                    aria-label={`Ligar para ${nameOf(e)}`}
                    className="press grid h-11 w-11 place-items-center rounded-full bg-success-soft text-success"
                  >
                    <Phone size={19} fill="currentColor" strokeWidth={0} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Sheet open={!!selected} onClose={() => setSelected(null)}>
        {selected && (
          <>
            <div className="mb-4 flex flex-col items-center text-center">
              <Avatar name={nameOf(selected)} size={72} className="mb-3 animate-pop" />
              <p className="text-xl font-bold text-ink">{nameOf(selected)}</p>
              <p className="text-sm text-muted">
                {selected.number} · {when(selected.startTime)}
              </p>
            </div>
            <SheetAction icon={<Phone size={20} />} label="Ligar" tone="primary" onClick={() => call(selected.number)} />
            <SheetAction
              icon={<Grid3x3 size={20} />}
              label="Editar antes de ligar"
              onClick={() => {
                setSelected(null)
                navigate(`/discador?number=${encodeURIComponent(selected.number)}`)
              }}
            />
            {!contacts.some((c) => c.number === selected.number) && (
              <SheetAction
                icon={<UserPlus size={20} />}
                label="Salvar nos contatos"
                onClick={async () => {
                  await adicionarContato(selected.displayName || selected.number, selected.number).catch(() => {})
                  setSelected(null)
                  load()
                }}
              />
            )}
            <SheetAction
              icon={<Trash2 size={20} />}
              label="Apagar do histórico"
              tone="danger"
              onClick={async () => {
                await excluirEntradaChamada(selected.id).catch(() => {})
                setSelected(null)
                load()
              }}
            />
          </>
        )}
      </Sheet>

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title="Limpar histórico?">
        <p className="mb-5 text-muted">Todas as chamadas recentes serão apagadas deste aparelho.</p>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-ghost bg-slate-100" onClick={() => setConfirmClear(false)}>
            Cancelar
          </button>
          <button
            className="btn bg-danger text-white"
            onClick={async () => {
              await limparHistoricoChamadas().catch(() => {})
              setConfirmClear(false)
              load()
            }}
          >
            Limpar
          </button>
        </div>
      </Sheet>
    </AppShell>
  )
}

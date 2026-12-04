import { useState, type PropsWithChildren, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Check, Clock, Grid3x3, LogOut, Plus, Trash2, Users } from 'lucide-react'
import { useSip } from '../sip/react/useSip'
import { clearSipConfig, removeAccount, saveActiveId } from '../sip/config/sipConfigStore'
import type { SipAccountInfo } from '../sip/types'
import { tap } from './haptics'
import { friendlyError } from './errors'
import { Sheet, SheetAction } from './Sheet'
import { Avatar } from './Avatar'

const TABS = [
  { to: '/discador', label: 'Teclado', icon: Grid3x3 },
  { to: '/historico', label: 'Recentes', icon: Clock },
  { to: '/contatos', label: 'Contatos', icon: Users },
]

/** Estrutura das telas logadas: cabeçalho com status da conta, conteúdo e abas embaixo. */
export function AppShell({ title, action, children }: PropsWithChildren<{ title: string; action?: ReactNode }>) {
  const sip = useSip()
  const navigate = useNavigate()
  const [accountOpen, setAccountOpen] = useState(false)
  const id = sip.snapshot.identity
  const online = sip.snapshot.connection === 'registered'
  const accounts: SipAccountInfo[] =
    sip.snapshot.accounts ??
    (id ? [{ id: `${id.username}@${id.domain}`, username: id.username, domain: id.domain, connection: sip.snapshot.connection }] : [])
  const activeId = sip.snapshot.activeAccount ?? accounts[0]?.id

  async function logoutAll() {
    setAccountOpen(false)
    await clearSipConfig().catch(() => {})
    if (sip.snapshot.callStatus !== 'idle') void sip.hangup().catch(() => {})
    void sip.unregisterAndDisconnect().catch(() => {})
    navigate('/')
  }

  async function choose(acc: SipAccountInfo) {
    tap(12)
    await sip.setActiveAccount(acc.id).catch(() => {})
    await saveActiveId(acc.id).catch(() => {})
  }

  async function remove(acc: SipAccountInfo) {
    if (accounts.length <= 1) return logoutAll()
    tap(15)
    await removeAccount(acc.id).catch(() => {})
    await sip.removeAccount(acc.id).catch(() => {})
  }

  const statusText = (a: SipAccountInfo) =>
    a.connection === 'registered' ? 'Conectada' : a.connection === 'error' ? friendlyError(a.lastError) || 'Erro' : 'Conectando…'
  const statusColor = (a: SipAccountInfo) =>
    a.connection === 'registered' ? 'bg-success' : a.connection === 'error' ? 'bg-danger' : 'bg-warn animate-pulse'

  return (
    <div className="flex h-full flex-col bg-background pt-safe">
      <header className="flex items-center justify-between px-5 pb-2 pt-4">
        <h1 className="text-[26px] font-bold tracking-tight text-ink">{title}</h1>
        <div className="flex items-center gap-2">
          {action}
          <button
            onClick={() => setAccountOpen(true)}
            className="press flex items-center gap-2 rounded-full bg-surface py-1.5 pl-1.5 pr-3 shadow-soft"
            aria-label="Conta"
          >
            <span className="relative">
              <Avatar name={id?.username ?? '?'} size={28} />
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${
                  online ? 'bg-success' : 'bg-warn animate-pulse'
                }`}
              />
            </span>
            <span className="text-sm font-medium text-ink">{id?.username ?? '—'}</span>
            {accounts.length > 1 && (
              <span className="rounded-full bg-primary-soft px-1.5 text-xs font-semibold text-primary">+{accounts.length - 1}</span>
            )}
          </button>
        </div>
      </header>

      <main className="relative min-h-0 flex-1">{children}</main>

      <nav className="flex justify-around border-t border-line bg-surface/90 px-2 pb-safe pt-1.5 backdrop-blur">
        {TABS.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className="press flex flex-1 flex-col items-center gap-0.5 py-1.5">
            {({ isActive }) => (
              <>
                <span
                  className={`grid h-8 w-16 place-items-center rounded-full transition-all duration-300 ${
                    isActive ? 'bg-primary-soft text-primary' : 'text-muted'
                  }`}
                >
                  <Icon size={21} strokeWidth={isActive ? 2.4 : 2} />
                </span>
                <span className={`text-xs font-medium ${isActive ? 'text-primary' : 'text-muted'}`}>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <Sheet open={accountOpen} onClose={() => setAccountOpen(false)} title={accounts.length > 1 ? 'Suas contas' : 'Sua conta'}>
        {accounts.length > 1 && <p className="-mt-1 mb-3 text-sm text-muted">Todas recebem chamadas. Toque para escolher por qual ligar.</p>}
        <ul className="mb-2 space-y-1.5">
          {accounts.map((a) => {
            const active = a.id === activeId
            return (
              <li
                key={a.id}
                className={`flex items-center gap-3 rounded-2xl border-2 p-2.5 transition-colors ${
                  active ? 'border-primary bg-primary-soft/60' : 'border-transparent bg-background'
                }`}
              >
                <button onClick={() => choose(a)} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className="relative">
                    <Avatar name={a.username} size={44} />
                    <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white ${statusColor(a)}`} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">
                      {a.username}
                      <span className="font-normal text-muted">@{a.domain}</span>
                    </span>
                    <span className={`block truncate text-sm ${a.connection === 'error' ? 'text-danger' : 'text-muted'}`}>
                      {active ? 'Ligações saem por esta · ' : ''}
                      {statusText(a)}
                    </span>
                  </span>
                  {active && <Check size={20} className="shrink-0 animate-pop text-primary" />}
                </button>
                <button
                  onClick={() => remove(a)}
                  aria-label={`Remover ${a.username}`}
                  className="press grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 size={18} />
                </button>
              </li>
            )
          })}
        </ul>
        <SheetAction
          icon={<Plus size={20} />}
          label="Adicionar conta"
          tone="primary"
          onClick={() => {
            setAccountOpen(false)
            navigate('/?add=1')
          }}
        />
        <SheetAction icon={<LogOut size={20} />} label={accounts.length > 1 ? 'Sair de todas' : 'Sair da conta'} tone="danger" onClick={logoutAll} />
      </Sheet>
    </div>
  )
}

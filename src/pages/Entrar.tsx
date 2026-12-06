import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeft, Eye, EyeOff, Loader2, Phone, QrCode, SlidersHorizontal } from 'lucide-react'
import {
  accountId,
  loadAccounts,
  loadActiveId,
  loadSipConfig,
  removeAccount,
  saveAccount,
  saveActiveId,
  staleCopies,
  toCredentials,
} from '../sip/config/sipConfigStore'
import { automaticPlan, connectFirst, type LoginConfig } from '../sip/config/loginPlan'
import { useSip } from '../sip/react/useSip'
import type { SipTransportProtocol } from '../sip/types'
import { Sheet } from '../ui/Sheet'
import { friendlyError } from '../ui/errors'

// Celular lê o QR com a câmera; no PC cola-se o link copiado no painel do PBX32.
const IS_MOBILE = /Android|iPhone|iPad/i.test(navigator.userAgent)

type QrAccount = { user: string; pass: string; name: string; server: string; port: number; id?: string | null; tlsPort?: number | null; fp?: string | null }
type TransportChoice = SipTransportProtocol | 'auto'

const TRANSPORTS: Array<{ value: TransportChoice; label: string; hint: string }> = [
  { value: 'auto', label: 'Automático', hint: 'TLS, depois UDP e TCP' },
  { value: 'udp', label: 'UDP', hint: 'Sem criptografia' },
  { value: 'tcp', label: 'TCP', hint: 'Redes restritas' },
  { value: 'tls', label: 'TLS', hint: 'Criptografado' },
  { value: 'wss', label: 'WSS', hint: 'WebRTC' },
]

export default function Entrar() {
  const navigate = useNavigate()
  const sip = useSip()
  const [params] = useSearchParams()
  const addMode = params.get('add') === '1'
  const autoTried = useRef(false)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [server, setServer] = useState('')
  const [port, setPort] = useState('')
  const [protocol, setProtocol] = useState<TransportChoice>('auto')
  const [showPass, setShowPass] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)
  const [qrOpen, setQrOpen] = useState(false)
  const [qrLink, setQrLink] = useState('')

  useEffect(() => {
    if (addMode) return
    let alive = true
    loadSipConfig().then((cfg) => {
      if (!alive || !cfg) return
      setUser(cfg.username ?? '')
      setPassword(cfg.password ?? '')
      setServer(cfg.server ?? '')
      setPort(cfg.port && cfg.port !== 5060 ? String(cfg.port) : '')
      // UDP salvo por versão anterior era só o padrão dela, não uma escolha
      const auto = cfg.autoTransport ?? (cfg.protocol ?? 'udp') === 'udp'
      setProtocol(auto ? 'auto' : (cfg.protocol ?? 'auto'))
    })
    return () => {
      alive = false
    }
  }, [addMode])

  // Reconecta sozinho com as contas salvas.
  useEffect(() => {
    if (addMode) return
    if (sip.isRegistered) {
      navigate('/discador', { replace: true })
      return
    }
    if (autoTried.current) return
    autoTried.current = true
    ;(async () => {
      const list = await loadAccounts()
      if (list.length === 0) return
      setBusy(true)
      try {
        await sip.restoreAccounts(list.map(toCredentials), (await loadActiveId()) ?? undefined)
        navigate('/discador', { replace: true })
      } catch {
        /* usuário pode corrigir os dados */
      } finally {
        setBusy(false)
      }
    })()
  }, [addMode, navigate, sip, sip.isRegistered])

  const portNum = port.trim() ? Number(port) : undefined
  const portValid = portNum === undefined || (Number.isInteger(portNum) && portNum > 0 && portNum < 65536)
  const canSubmit = user.trim() && password && server.trim() && portValid && !busy

  // getCfg devolve uma configuração ou, em ordem de preferência, várias (TLS, UDP e TCP): a seguinte só é
  // tentada se a anterior falhar por transporte. Mesmo id: a nova substitui a que falhou no núcleo.
  async function login(getCfg: () => Promise<LoginConfig | LoginConfig[]>) {
    setError(null)
    setBusy(true)
    try {
      const got = await getCfg()
      const cfg = await connectFirst(Array.isArray(got) ? got : [got], (c) => sip.connectAndRegister({ ...c, id: accountId(c) }))
      const saved = await saveAccount({ ...cfg, status: 'online' }, !addMode)
      // só depois de a conta nova conectar: um login que falha não apaga a que funciona
      const activeId = await loadActiveId()
      for (const old of await staleCopies(saved)) {
        await sip.removeAccount(old.id)
        await removeAccount(old.id)
        if (activeId === old.id) {
          await saveActiveId(saved.id)
          await sip.setActiveAccount(saved.id)
        }
      }
      navigate('/discador', { replace: true })
    } catch (err) {
      // erros do login por QR já vêm em português do Rust, como texto
      setError(typeof err === 'string' ? err : err instanceof Error ? friendlyError(err.message) : 'Não foi possível entrar')
      setShakeKey((k) => k + 1)
    } finally {
      setBusy(false)
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    void login(async () => {
      const base = { username: user.trim(), password, server: server.trim(), port: portNum }
      // conta que já entrou por QR: o certificado fixado continua valendo no login manual
      const tlsFp = (await loadAccounts()).find((a) => a.id === accountId(base))?.tlsFp
      return protocol === 'auto' ? automaticPlan({ ...base, tlsFp }) : { ...base, tlsFp, protocol, autoTransport: false }
    })
  }

  // O PBX entrega a conta uma única vez, cifrada com a chave do QR (ver src-tauri/src/qr_login.rs).
  function loginWithQr(link: string) {
    setQrOpen(false)
    setQrLink('')
    void login(async () => {
      const a = await invoke<QrAccount>('qr_login', { link })
      // PBX com TLS: primeiro SIP cifrado e só o certificado dele (a impressão digital vem cifrada no QR);
      // se o TLS não conectar (porta fechada, núcleo sem TLS), UDP e TCP. A conta do QR vale uma vez: todas as
      // configurações saem da mesma resposta.
      const base = { username: a.user, password: a.pass, server: a.server, pbxId: a.id ?? undefined, autoTransport: true }
      const udp: LoginConfig = { ...base, port: a.port === 5060 ? undefined : a.port, protocol: 'udp' }
      const tcp: LoginConfig = { ...udp, protocol: 'tcp' }
      if (!(a.tlsPort && a.fp)) return [udp, tcp]
      const tls: LoginConfig = { ...base, port: a.tlsPort === 5061 ? undefined : a.tlsPort, protocol: 'tls', tlsFp: a.fp }
      return [tls, udp, tcp]
    })
  }

  async function scanQr() {
    if (!IS_MOBILE) {
      setQrOpen(true)
      return
    }
    setError(null)
    try {
      const { scan, Format, checkPermissions, requestPermissions } = await import('@tauri-apps/plugin-barcode-scanner')
      let perm = await checkPermissions()
      if (perm !== 'granted') perm = await requestPermissions()
      if (perm !== 'granted') {
        setError('Permita o uso da câmera para ler o QR code.')
        return
      }
      const r = await scan({ formats: [Format.QRCode], windowed: false })
      if (r?.content) loginWithQr(r.content)
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err)
      if (!/cancel/i.test(msg)) setError('Não consegui ler o QR code.')
    }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background pt-safe pb-safe">
      {addMode && (
        <button
          onClick={() => navigate(-1)}
          className="press ml-3 mt-3 grid h-11 w-11 place-items-center rounded-full text-ink hover:bg-slate-100"
          aria-label="Voltar"
        >
          <ArrowLeft size={22} />
        </button>
      )}
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-6 py-8">
        <div className="mb-8 animate-slide-up text-center">
          <div className="mx-auto mb-4 grid h-16 w-16 animate-pop place-items-center rounded-[22px] bg-primary text-white shadow-lift">
            <Phone size={30} strokeWidth={2.2} />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-ink">{addMode ? 'Nova conta' : 'Echo'}</h1>
          <p className="mt-1 text-base text-muted">
            {addMode ? 'As outras contas continuam conectadas' : 'Entre com seu ramal para começar a ligar'}
          </p>
        </div>

        <form key={shakeKey} onSubmit={submit} className={`space-y-3 ${shakeKey ? 'animate-shake' : ''}`}>
          <label className="block animate-slide-up [animation-delay:60ms]">
            <span className="mb-1.5 block px-1 text-sm font-medium text-muted">Ramal</span>
            <input className="field" value={user} onChange={(e) => setUser(e.target.value)} placeholder="Ex.: 1001" autoComplete="username" autoCapitalize="none" />
          </label>

          <label className="block animate-slide-up [animation-delay:120ms]">
            <span className="mb-1.5 block px-1 text-sm font-medium text-muted">Senha</span>
            <span className="relative block">
              <input
                className="field pr-12"
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Senha do ramal"
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                tabIndex={-1}
                className="press absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-slate-100"
                aria-label={showPass ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPass ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </span>
          </label>

          <label className="block animate-slide-up [animation-delay:180ms]">
            <span className="mb-1.5 block px-1 text-sm font-medium text-muted">Servidor</span>
            <input
              className="field"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="pbx.suaempresa.com"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>

          {error && (
            <p className="animate-fade-in rounded-2xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger">{error}</p>
          )}

          <div className="animate-slide-up space-y-2 pt-2 [animation-delay:240ms]">
            <button type="submit" disabled={!canSubmit} className="btn-primary w-full">
              {busy ? <Loader2 size={20} className="animate-spin" /> : null}
              {busy ? 'Conectando…' : addMode ? 'Adicionar conta' : 'Entrar'}
            </button>
            <button type="button" onClick={() => void scanQr()} disabled={busy} className="btn-ghost w-full">
              <QrCode size={19} />
              Entrar com QR code
            </button>
            <button type="button" onClick={() => setAdvanced(true)} className="btn-ghost w-full text-sm text-muted">
              <SlidersHorizontal size={17} />
              Avançado · {protocol === 'auto' ? 'Automático' : protocol.toUpperCase()}
              {portNum ? ` · ${portNum}` : ''}
            </button>
          </div>
        </form>
      </div>

      <Sheet open={qrOpen} onClose={() => setQrOpen(false)} title="Entrar com QR code">
        <p className="mb-4 text-sm text-muted">
          No painel do PBX32, abra o QR do ramal e toque em “Copiar link”. Cole aqui. O link vale uma vez, por 5 minutos.
        </p>
        <input
          className="field"
          value={qrLink}
          onChange={(e) => setQrLink(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && qrLink.trim() && loginWithQr(qrLink.trim())}
          placeholder="echo://login?…"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" disabled={!qrLink.trim()} onClick={() => loginWithQr(qrLink.trim())} className="btn-primary mt-5 w-full">
          Entrar
        </button>
      </Sheet>

      <Sheet open={advanced} onClose={() => setAdvanced(false)} title="Conexão">
        <p className="mb-4 text-sm text-muted">Só mude se o seu provedor pedir.</p>
        <span className="mb-2 block text-sm font-medium text-muted">Transporte</span>
        <div className="mb-5 grid grid-cols-2 gap-2">
          {TRANSPORTS.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setProtocol(t.value)}
              className={`press rounded-2xl border-2 px-4 py-3 text-left transition-colors ${
                protocol === t.value ? 'border-primary bg-primary-soft' : 'border-line bg-surface'
              }`}
            >
              <span className={`block font-semibold ${protocol === t.value ? 'text-primary' : 'text-ink'}`}>{t.label}</span>
              <span className="text-xs text-muted">{t.hint}</span>
            </button>
          ))}
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-muted">Porta</span>
          <input
            className={`field ${portValid ? '' : 'border-danger focus:border-danger focus:ring-danger/15'}`}
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
            onKeyDown={(e) => e.key === 'Enter' && setAdvanced(false)}
            enterKeyHint="done"
            placeholder={protocol === 'tls' ? '5061 (padrão)' : protocol === 'wss' ? '8089' : protocol === 'auto' ? 'Padrão' : '5060 (padrão)'}
            inputMode="numeric"
          />
        </label>
        <button type="button" onClick={() => setAdvanced(false)} className="btn-primary mt-5 w-full">
          Pronto
        </button>
      </Sheet>
    </div>
  )
}

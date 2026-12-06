/**
 * Cliente SIP nativo: Rust + PJSIP via comandos Tauri.
 *
 * O núcleo Rust é a fonte da verdade: a cada mudança emite o snapshot completo
 * (`sip://snapshot`) já no formato de SipClientSnapshot. Aqui não há máquina de
 * estados duplicada: apenas encaminhamos comandos e repassamos o snapshot.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { SipClientSnapshot, SipCredentials } from '../types'
import type { ISipClient, SipClientEvents } from '../core/sipClientInterface'

const REGISTER_TIMEOUT_MS = 15000

export class NativeSipClient implements ISipClient {
  private snapshot: SipClientSnapshot = { connection: 'idle', callStatus: 'idle' }
  private unlisten: UnlistenFn | null = null
  private domain = ''
  private waiters: Array<(s: SipClientSnapshot) => boolean> = []
  private readonly onOnline = () => {
    void invoke('sip_network_changed').catch(() => {})
  }

  constructor(private readonly events: SipClientEvents) {}

  getSnapshot(): SipClientSnapshot {
    return this.snapshot
  }

  private apply(next: SipClientSnapshot) {
    this.snapshot = next
    this.events.onSnapshot(next)
    this.waiters = this.waiters.filter((w) => !w(next))
  }

  private async ensureListener() {
    if (this.unlisten) return
    this.unlisten = await listen<SipClientSnapshot>('sip://snapshot', (e) => this.apply(e.payload))
    window.addEventListener('online', this.onOnline)
  }

  private waitFor(pred: (s: SipClientSnapshot) => boolean, timeoutMs: number): Promise<SipClientSnapshot> {
    if (pred(this.snapshot)) return Promise.resolve(this.snapshot)
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter)
        reject(new Error('Tempo esgotado aguardando o servidor SIP'))
      }, timeoutMs)
      const waiter = (s: SipClientSnapshot) => {
        if (!pred(s)) return false
        window.clearTimeout(timer)
        resolve(s)
        return true
      }
      this.waiters.push(waiter)
    })
  }

  private static idOf(c: SipCredentials) {
    return c.id || `${c.username.trim()}@${c.server.trim()}`
  }

  private async add(c: SipCredentials) {
    const transport = c.protocol === 'wss' ? 'udp' : (c.protocol ?? 'udp')
    await invoke('sip_register', {
      credentials: { id: NativeSipClient.idOf(c), username: c.username, password: c.password, server: c.server, port: c.port, transport, tlsFp: c.tlsFp },
    })
  }

  /** Aguarda o resultado do registro de uma conta específica. */
  private async waitAccount(id: string): Promise<void> {
    const s = await this.waitFor((snap) => {
      const a = snap.accounts?.find((x) => x.id === id)
      return !!a && (a.connection === 'registered' || a.connection === 'error')
    }, REGISTER_TIMEOUT_MS)
    const a = s.accounts?.find((x) => x.id === id)
    if (a?.connection === 'error') throw new Error(a.lastError || 'Falha no registro')
  }

  /** Adiciona (ou atualiza) uma conta e aguarda o registro dela. As demais continuam registradas. */
  async connectAndRegister(credentials: SipCredentials): Promise<void> {
    await this.ensureListener()
    this.domain = credentials.server
    // Mesma conta de novo (outro transporte): o resultado da tentativa anterior não vale para esta.
    const id = NativeSipClient.idOf(credentials)
    this.snapshot = { ...this.snapshot, accounts: this.snapshot.accounts?.filter((a) => a.id !== id) }
    await this.add(credentials)
    await this.waitAccount(id)
  }

  /** Registra várias contas de uma vez; aguarda só a indicada (se houver). */
  async registerMany(accounts: SipCredentials[], waitFor?: string): Promise<void> {
    await this.ensureListener()
    for (const c of accounts) await this.add(c)
    if (waitFor) await this.waitAccount(waitFor)
  }

  async removeAccount(id: string): Promise<void> {
    await invoke('sip_unregister', { id })
  }

  async setActiveAccount(id: string): Promise<void> {
    await invoke('sip_set_active', { id })
  }

  async unregisterAndDisconnect(): Promise<void> {
    try {
      await invoke('sip_unregister', { id: null })
      await invoke('sip_shutdown')
    } finally {
      this.unlisten?.()
      this.unlisten = null
      window.removeEventListener('online', this.onOnline)
      this.apply({ connection: 'unregistered', callStatus: 'idle', muted: false, accounts: [] })
    }
  }

  setMuted(nextMuted: boolean): boolean {
    void invoke('sip_set_muted', { muted: nextMuted })
    return true
  }

  toggleMuted(): boolean {
    return this.setMuted(!this.snapshot.muted)
  }

  isMuted(): boolean {
    return !!this.snapshot.muted
  }

  async setHold(hold: boolean): Promise<void> {
    await invoke('sip_set_hold', { hold })
  }

  async startCall(target: string): Promise<void> {
    await invoke('sip_call', { target })
  }

  async answer(): Promise<void> {
    await invoke('sip_answer')
  }

  async reject(): Promise<void> {
    await invoke('sip_reject')
  }

  async hangup(): Promise<void> {
    await invoke('sip_hangup')
  }

  async transferBlind(target: string): Promise<void> {
    await invoke('sip_transfer_blind', { target })
  }

  async transferAttended(target: string): Promise<void> {
    await invoke('sip_transfer_attended', { target })
  }

  sendDtmf(tones: string): boolean {
    void invoke('sip_dtmf', { digits: tones }).catch(() => {})
    return true
  }

  getDomain(): string | undefined {
    return this.domain
  }

  getActiveSession(): undefined {
    return undefined
  }

  getActiveInvitation(): undefined {
    return undefined
  }

  getActiveInviter(): undefined {
    return undefined
  }
}

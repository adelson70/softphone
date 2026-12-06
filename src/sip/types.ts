import type { Invitation, Inviter, Registerer, Session, SessionState, UserAgent } from 'sip.js'

export type SipTransportProtocol = 'udp' | 'tcp' | 'tls' | 'wss'

export type SipCredentials = {
  /** Identificador da conta (multicontas no núcleo nativo). Padrão: usuario@servidor */
  id?: string
  username: string
  password: string
  /** Pode ser domínio (ex: sip.suaempresa.com) ou URL WS/WSS completa (ex: wss://sip.suaempresa.com:8089/ws) */
  server: string
  /** Porta quando `server` não for URL completa. Padrão: 5060 */
  port?: number
  /** Path do websocket quando `server` não for URL completa. Padrão: /ws */
  wsPath?: string
  /** Protocolo de transporte quando `server` não for URL completa. Padrão: wss */
  protocol?: SipTransportProtocol
  /** TLS: SHA-256 (hex) do certificado do servidor; só ele é aceito (login por QR do PBX32) */
  tlsFp?: string
}

export type SipConnectionState = 'idle' | 'connecting' | 'connected' | 'registered' | 'unregistered' | 'error'

export type SipCallDirection = 'outgoing' | 'incoming'

export type CallStatus =
  | 'idle'
  | 'dialing'
  | 'ringing'
  | 'incoming'
  | 'established'
  | 'terminating'
  | 'terminated'
  | 'failed'

export type IncomingCallInfo = {
  displayName?: string
  user?: string
  uri?: string
  /** id da conta que recebeu (núcleo nativo) */
  account?: string
}

export type SipAccountInfo = {
  id: string
  username: string
  domain: string
  connection: SipConnectionState
  lastError?: string
}

export type SipIdentity = {
  username: string
  domain: string
}

export type SipClientSnapshot = {
  connection: SipConnectionState
  callStatus: CallStatus
  callDirection?: SipCallDirection
  incoming?: IncomingCallInfo
  lastError?: string
  identity?: SipIdentity
  muted?: boolean
  /** URI/número da chamada saindo (quando callDirection === 'outgoing') */
  remoteUri?: string
  /** Chamada em espera (núcleo nativo) */
  held?: boolean
  /** epoch ms em que a chamada foi atendida (núcleo nativo) */
  connectedAt?: number
  /** Contas registradas ao mesmo tempo (núcleo nativo) */
  accounts?: SipAccountInfo[]
  /** Conta usada para ligar; `connection`/`identity` refletem esta conta */
  activeAccount?: string
  /** Informativo: estado nativo do sip.js, quando houver sessão ativa */
  sipSessionState?: SessionState
}

export type SipRuntime = {
  userAgent?: UserAgent
  registerer?: Registerer
  session?: Session
  inviter?: Inviter
  invitation?: Invitation
}

export type SipClientEvents = {
  onSnapshot: (snap: SipClientSnapshot) => void
}



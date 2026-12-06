import { createContext, useEffect, useMemo, useRef, useState, useCallback } from 'react'
import type { PropsWithChildren } from 'react'
import type { SipClientSnapshot, SipCredentials, SipTransportProtocol } from '../types'
import type { ISipClient } from '../core/sipClientInterface'
import { createSipClient, requiresNative } from '../core/sipClientFactory'
import { bindRemoteAudio } from '../media/audioBinding'
import { handleDtmf, playLocalDtmfTone } from '../media/dtmf'
import { useCallAudioFeedback } from './useCallAudioFeedback'
import { useCallHistory } from './useCallHistory'
import { useOptimistic } from './useOptimistic'

export type SipContextValue = {
  snapshot: SipClientSnapshot
  isRegistered: boolean
  callDurationSec: number
  speakerOn: boolean
  /** Indica se está usando o backend nativo (PJSIP) */
  isNativeBackend: boolean

  connectAndRegister: (credentials: SipCredentials) => Promise<void>
  /** Registra todas as contas salvas; resolve quando a conta ativa registrar. */
  restoreAccounts: (accounts: SipCredentials[], activeId?: string) => Promise<void>
  removeAccount: (id: string) => Promise<void>
  setActiveAccount: (id: string) => Promise<void>
  unregisterAndDisconnect: () => Promise<void>
  startCall: (target: string) => Promise<void>
  answer: () => Promise<void>
  reject: () => Promise<void>
  hangup: () => Promise<void>
  sendDtmf: (key: string, opts?: { playLocal?: boolean; sendRemote?: boolean }) => boolean
  toggleMute: () => boolean
  toggleSpeaker: () => void
  toggleHold: () => Promise<void>
  transferBlind: (target: string) => Promise<void>
  transferAttended: (target: string) => Promise<void>
}

export const SipContext = createContext<SipContextValue | null>(null)

export function SipProvider({ children }: PropsWithChildren) {
  const [snapshot, setSnapshot] = useState<SipClientSnapshot>({ connection: 'idle', callStatus: 'idle' })
  const [callDurationSec, setCallDurationSec] = useState(0)
  const [speakerOn, setSpeakerOn] = useState(false)
  const [currentProtocol, setCurrentProtocol] = useState<SipTransportProtocol>('wss')
  // O login pode trocar de transporte sem novo render: o estado da closure ainda seria o antigo e o núcleo,
  // que é o mesmo para UDP/TCP/TLS, seria desligado no meio da segunda tentativa.
  const protocolRef = useRef<SipTransportProtocol>('wss')

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null)
  const clientRef = useRef<ISipClient | null>(null)
  const timerRef = useRef<number | null>(null)

  // Verifica se está usando backend nativo
  const isNativeBackend = requiresNative(currentProtocol)

  // Função para criar/recriar o cliente baseado no protocolo
  const getOrCreateClient = useCallback((protocol: SipTransportProtocol): ISipClient => {
    // Se protocolo mudou ou cliente não existe, cria novo
    // Só troca de cliente quando muda o backend (nativo <-> sip.js): UDP/TCP/TLS compartilham o núcleo.
    if (!clientRef.current || requiresNative(protocolRef.current) !== requiresNative(protocol)) {
      // Limpar cliente anterior se existir
      if (clientRef.current) {
        clientRef.current.unregisterAndDisconnect().catch(() => {})
      }

      clientRef.current = createSipClient(protocol, {
        onSnapshot: (snap) => {
          console.log('[SipProvider] onSnapshot - Snapshot atualizado:', {
            protocol,
            snapshot: { ...snap },
            timestamp: new Date().toISOString()
          })
          setSnapshot(snap)
        },
      })
      protocolRef.current = protocol
      setCurrentProtocol(protocol)
    }

    return clientRef.current
  }, [])

  // Timer simples (UI)
  useEffect(() => {
    if (snapshot.callStatus !== 'established') {
      setCallDurationSec(0)
      if (timerRef.current) window.clearInterval(timerRef.current)
      timerRef.current = null
      return
    }
    const started = Date.now()
    if (timerRef.current) window.clearInterval(timerRef.current)
    timerRef.current = window.setInterval(() => {
      setCallDurationSec(Math.floor((Date.now() - started) / 1000))
    }, 1000)
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [snapshot.callStatus])

  // Bind do áudio remoto quando estabelece a sessão (apenas para WebSocket/WebRTC)
  useEffect(() => {
    const client = clientRef.current
    const audioEl = remoteAudioRef.current
    if (!client || !audioEl) return
    
    // Se a chamada foi cancelada/terminada, para o áudio imediatamente
    if (snapshot.callStatus === 'idle' || snapshot.callStatus === 'terminating' || snapshot.callStatus === 'terminated') {
      audioEl.pause()
      audioEl.srcObject = null
      return
    }
    
    if (snapshot.callStatus !== 'established') return
    
    // Bind de áudio apenas para WebSocket (WebRTC)
    // O backend nativo gerencia áudio internamente via PJSIP
    if (!isNativeBackend) {
      const session = client.getActiveSession()
      if (!session) return
      bindRemoteAudio(session, audioEl)
    }
  }, [snapshot.callStatus, snapshot.sipSessionState, isNativeBackend])

  // Viva-voz (primeira versão): controla volume do áudio remoto.
  useEffect(() => {
    const audioEl = remoteAudioRef.current
    if (!audioEl) return
    audioEl.volume = speakerOn ? 1.0 : 0.35
  }, [speakerOn])

  // Sons de feedback de chamada
  useCallAudioFeedback(snapshot)

  // Histórico de chamadas
  useCallHistory({ snapshot })

  // Chamada recebida com o app em segundo plano: o núcleo Rust mostra o aviso nativo (call_alert.rs).

  // A UI lê `view` (real + otimista); histórico e sons seguem o snapshot real.
  const { view, run } = useOptimistic(snapshot)

  const value = useMemo<SipContextValue>(() => {
    const need = () => {
      const client = clientRef.current
      if (!client) throw new Error('Cliente não inicializado')
      return client
    }
    return {
      snapshot: view,
      isRegistered: view.connection === 'registered' || !!view.accounts?.some((a) => a.connection === 'registered'),
      callDurationSec,
      speakerOn,
      isNativeBackend,

      connectAndRegister: async (credentials) => {
        const protocol = credentials.protocol ?? 'wss'
        const hasOthers = (snapshot.accounts?.length ?? 0) > 0 || snapshot.connection === 'registered'
        if (hasOthers && requiresNative(protocolRef.current) !== requiresNative(protocol)) {
          throw new Error('Contas WSS não podem ser usadas junto com contas UDP/TCP/TLS')
        }
        const client = getOrCreateClient(protocol)
        await client.connectAndRegister(credentials)
      },

      restoreAccounts: async (accounts, activeId) => {
        if (accounts.length === 0) return
        const native = accounts.filter((a) => requiresNative(a.protocol ?? 'udp'))
        if (native.length === 0) {
          // Conta WSS (sip.js): uma por vez.
          await getOrCreateClient('wss').connectAndRegister(accounts.find((a) => a.id === activeId) ?? accounts[0])
          return
        }
        const client = getOrCreateClient(native[0].protocol ?? 'udp')
        const wait = native.some((a) => a.id === activeId) ? activeId : native[0].id
        await client.registerMany!(native, wait)
        if (activeId && native.some((a) => a.id === activeId)) await client.setActiveAccount?.(activeId)
      },

      removeAccount: async (id) => {
        const accounts = view.accounts?.filter((a) => a.id !== id)
        await run({ accounts }, () => clientRef.current?.removeAccount?.(id))
      },

      setActiveAccount: async (id) => {
        const a = view.accounts?.find((x) => x.id === id)
        const patch = a
          ? { activeAccount: id, identity: { username: a.username, domain: a.domain }, connection: a.connection }
          : { activeAccount: id }
        await run(patch, () => clientRef.current?.setActiveAccount?.(id))
      },

      unregisterAndDisconnect: async () => {
        const client = clientRef.current
        if (client) {
          await client.unregisterAndDisconnect()
        }
      },

      startCall: async (target) => {
        const client = need()
        await run(
          { callStatus: 'dialing', callDirection: 'outgoing', remoteUri: target.trim(), incoming: undefined, lastError: undefined, held: false, muted: false },
          () => client.startCall(target),
        )
      },

      answer: async () => {
        const client = need()
        await run({ callStatus: 'established', connectedAt: Date.now() }, () => client.answer())
      },

      reject: async () => {
        const client = need()
        await run({ callStatus: 'idle' }, () => client.reject())
      },

      hangup: async () => {
        const client = need()
        await run({ callStatus: 'idle' }, () => client.hangup())
      },

      sendDtmf: (key, opts) => {
        const client = clientRef.current
        const playLocal = opts?.playLocal ?? true
        const sendRemote = opts?.sendRemote ?? true

        // Sempre tocar som local se solicitado
        if (playLocal) {
          playLocalDtmfTone(key)
        }

        if (!client || !sendRemote) return playLocal

        // Para backend nativo, usar sendDtmf diretamente
        if (isNativeBackend) {
          return client.sendDtmf(key)
        }

        // Para WebSocket, usar handleDtmf que trabalha com a sessão
        const session = client.getActiveSession()
        return handleDtmf(session, key, {
          playLocal: false, // Já tocamos acima
          sendRemote: true,
        })
      },

      toggleMute: () => {
        const client = clientRef.current
        if (!client) return false
        const next = !view.muted
        void run({ muted: next }, () => client.setMuted(next)).catch(() => {})
        return true
      },

      toggleSpeaker: () => setSpeakerOn((prev) => !prev),

      toggleHold: async () => {
        const client = clientRef.current
        if (!client?.setHold) return
        const next = !view.held
        await run({ held: next }, () => client.setHold!(next))
      },

      transferBlind: async (target) => {
        const client = clientRef.current
        if (!client) throw new Error('Cliente não inicializado')
        await client.transferBlind(target)
      },

      transferAttended: async (target) => {
        const client = clientRef.current
        if (!client) throw new Error('Cliente não inicializado')
        await client.transferAttended(target)
      },
    }
  }, [snapshot, view, run, callDurationSec, speakerOn, isNativeBackend, getOrCreateClient])

  return (
    <SipContext.Provider value={value}>
      {children}
      {/* Elemento de áudio apenas necessário para WebSocket/WebRTC */}
      {!isNativeBackend && (
        <audio ref={remoteAudioRef} autoPlay playsInline style={{ display: 'none' }} />
      )}
    </SipContext.Provider>
  )
}

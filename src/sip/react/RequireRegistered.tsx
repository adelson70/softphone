import { useEffect, useMemo, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadAccounts, loadActiveId, clearSipConfig, toCredentials } from '../config/sipConfigStore'
import { useSip } from './useSip'

export function RequireRegistered({ children }: PropsWithChildren) {
  const sip = useSip()
  const navigate = useNavigate()
  const startedRef = useRef(false)
  const registrationAbortedRef = useRef(false)
  const [label, setLabel] = useState<string>('')

  const isRegistered = sip.isRegistered

  // Verificar se há chamada ativa (deve mostrar a UI mesmo se não estiver registrado ainda)
  const hasActiveCall = useMemo(() => {
    const status = sip.snapshot.callStatus
    return status === 'dialing' || 
           status === 'ringing' || 
           status === 'incoming' || 
           status === 'established'
  }, [sip.snapshot.callStatus])

  // Permitir renderização se estiver registrado OU se houver chamada ativa
  // Lógica simples e direta - sem otimizações que podem causar problemas
  const shouldRenderChildren = isRegistered || hasActiveCall

  useEffect(() => {
    if (shouldRenderChildren) return
    if (startedRef.current) return
    if (registrationAbortedRef.current) return
    startedRef.current = true

    ;(async () => {
      const list = await loadAccounts()
      if (list.length === 0) {
        navigate('/')
        return
      }
      const activeId = (await loadActiveId()) ?? list[0].id
      const active = list.find((a) => a.id === activeId) ?? list[0]
      setLabel(`${active.username}@${active.server}`)

      try {
        if (registrationAbortedRef.current) return
        await sip.restoreAccounts(list.map(toCredentials), activeId)
      } catch {
        // Só navegar para login se não foi explicitamente cancelado
        if (!registrationAbortedRef.current) {
          navigate('/')
        }
      }
    })()
  }, [shouldRenderChildren, navigate, sip])

  // Navegar para /discador quando uma chamada é iniciada (apenas uma vez)
  const hasNavigatedRef = useRef(false)
  useEffect(() => {
    if (hasActiveCall) {
      const currentPath = window.location.hash.replace('#', '')
      if (currentPath !== '/discador' && currentPath !== '/' && !hasNavigatedRef.current) {
        hasNavigatedRef.current = true
        navigate('/discador')
      }
    } else {
      // Reset quando não há chamada ativa
      hasNavigatedRef.current = false
    }
  }, [hasActiveCall, navigate])

  // Log de decisão de renderização
  useEffect(() => {
    console.log('[RequireRegistered] Decisão de renderização:', {
      isRegistered,
      hasActiveCall,
      shouldRenderChildren,
      callStatus: sip.snapshot.callStatus,
      connection: sip.snapshot.connection,
      callDirection: sip.snapshot.callDirection,
      remoteUri: sip.snapshot.remoteUri || 'vazio',
      snapshot: { ...sip.snapshot },
      renderizando: shouldRenderChildren ? 'CHILDREN' : 'TELA_CONECTANDO',
      timestamp: new Date().toISOString()
    })
  }, [isRegistered, hasActiveCall, shouldRenderChildren, sip.snapshot])

  // Renderizar children se estiver registrado OU se houver chamada ativa
  if (shouldRenderChildren) return <>{children}</>

  // Tela simples de “conectando”; evita renderizar páginas protegidas antes do registro.
  return (
    <div className="flex h-full flex-col items-center justify-center bg-background px-8 pt-safe pb-safe text-center">
      <div className="relative mb-6 grid place-items-center">
        <span className="absolute h-16 w-16 animate-ring rounded-full bg-primary/25" />
        <span className="relative h-16 w-16 animate-pop rounded-full bg-primary-soft" />
      </div>
      <h1 className="text-xl font-semibold text-ink">Conectando…</h1>
      <p className="mt-1 text-sm text-muted">
        {label ? <>Entrando como <span className="font-semibold text-ink">{label}</span></> : 'Carregando sua conta'}
      </p>
      <div className="mt-8 w-full max-w-xs">
          <button
            type="button"
            className="btn-ghost w-full bg-surface text-sm shadow-soft"
            onClick={async () => {
              // Marcar que o registro foi cancelado
              registrationAbortedRef.current = true
              
              try {
                // Cancelar registro/desconectar se estiver em andamento
                await sip.unregisterAndDisconnect()
              } catch (error) {
                console.warn('[RequireRegistered] Erro ao desconectar:', error)
              }
              
              try {
                // Limpar credenciais do cache
                await clearSipConfig()
              } catch (error) {
                console.warn('[RequireRegistered] Erro ao limpar credenciais:', error)
              }
              
              // Resetar flag de início para permitir nova tentativa
              startedRef.current = false
              
              // Navegar para o login
              navigate('/')
            }}
          >
            Voltar para o login
          </button>
      </div>
    </div>
  )
}



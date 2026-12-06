import type { SipTransportProtocol } from '../types'

export type LoginConfig = {
  username: string
  password: string
  server: string
  port?: number
  protocol: SipTransportProtocol
  pbxId?: string
  tlsFp?: string
  /** Transporte escolhido pelo app, não pela pessoa: o próximo login volta a tentar TLS primeiro. */
  autoTransport?: boolean
}

type Manual = Omit<LoginConfig, 'protocol' | 'autoTransport'>

/**
 * "Automático": TLS, depois UDP, depois TCP. Porta digitada vale para os três, menos a 5060, que é a padrão
 * sem cifra (o TLS usa a 5061). Sem `tlsFp` (só o QR traz) o TLS cifra, mas não confere quem é o servidor.
 */
export function automaticPlan(base: Manual): LoginConfig[] {
  if (/^wss?:\/\//i.test(base.server)) return [{ ...base, protocol: 'wss', autoTransport: true }]
  const typed = base.port ?? Number(base.server.match(/^[^:]+:(\d+)$/)?.[1] ?? 5060)
  const tls = typed === 5060 ? 5061 : typed
  return [
    { ...base, port: tls === 5061 && base.port === undefined && !base.server.includes(':') ? undefined : tls, protocol: 'tls', autoTransport: true },
    { ...base, protocol: 'udp', autoTransport: true },
    { ...base, protocol: 'tcp', autoTransport: true },
  ]
}

/**
 * Troca de transporte só quando a conexão falhou. Senha ou ramal recusados (401/403/404/407) dariam o mesmo
 * nos outros; certificado que não é o fixado pode ser alguém no meio: nunca cair para um transporte sem cifra.
 */
export function canFallBack(err: unknown): boolean {
  const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
  return !/certificado|\b40[1347]\b/i.test(msg)
}

/** Tenta as configurações em ordem e devolve a que registrou; a seguinte só entra se a anterior não conectou. */
export async function connectFirst(cfgs: LoginConfig[], connect: (cfg: LoginConfig) => Promise<void>): Promise<LoginConfig> {
  for (let i = 0; ; i++) {
    try {
      await connect(cfgs[i])
      return cfgs[i]
    } catch (err) {
      if (i + 1 >= cfgs.length || !canFallBack(err)) throw err
      console.warn(`[login] ${cfgs[i].protocol} falhou, tentando ${cfgs[i + 1].protocol}:`, err)
    }
  }
}

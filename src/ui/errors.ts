/** Traduz códigos SIP e erros do PJSIP para frases curtas em português (o texto original segue nos logs). */
const BY_CODE: Record<number, string> = {
  403: 'Ramal ou senha incorretos',
  401: 'Ramal ou senha incorretos',
  404: 'Número não existe',
  405: 'O servidor não aceitou o pedido',
  407: 'Ramal ou senha incorretos',
  408: 'Sem resposta do servidor',
  410: 'Número não existe mais',
  415: 'O outro lado não aceitou o formato',
  480: 'Não atendeu ou está indisponível',
  481: 'A chamada já terminou',
  484: 'Número incompleto',
  486: 'Ocupado',
  487: 'Chamada cancelada',
  488: 'O outro lado não aceitou o áudio',
  491: 'Pedido em andamento, tente de novo',
  500: 'Erro no servidor',
  501: 'O servidor não suporta esta função',
  502: 'Falha no servidor intermediário',
  503: 'Servidor ocupado, tente de novo',
  504: 'Sem resposta do servidor',
  600: 'Ocupado',
  603: 'Chamada recusada',
  604: 'Número não existe',
}

/** Mensagens do PJSIP (pj_strerror) e do sistema que podem chegar em inglês. */
const BY_TEXT: [RegExp, string][] = [
  [/unsuitable transport|unsupported transport|PJSIP_ETPNOTSUITABLE|PJSIP_EUNSUPTRANSPORT|transport.*not available/i, 'transporte incompatível com o servidor (UDP/TCP/TLS)'],
  [/connection refused|ECONNREFUSED/i, 'o servidor recusou a conexão'],
  [/network is unreachable|no route to host|ENETUNREACH|EHOSTUNREACH/i, 'sem rede ou servidor inalcançável'],
  [/resolve|gethostbyname|PJ_ERESOLVE|\bDNS\b/i, 'servidor não encontrado'],
  [/invalid uri|PJSIP_EINVALIDURI|invalid.*address/i, 'endereço inválido'],
  [/connection reset|broken pipe|ECONNRESET|EPIPE/i, 'a conexão com o servidor caiu'],
  [/\bssl\b|\btls\b|certificate/i, 'falha na conexão segura (TLS)'],
  [/timed? ?out|timeout|tempo esgotado/i, 'sem resposta do servidor'],
  [/\bbusy\b|EBUSY/i, 'ocupado, tente de novo'],
  [/invalid operation|PJ_EINVALIDOP|invalid state/i, 'ação indisponível neste momento'],
  [/not found|PJ_ENOTFOUND/i, 'não encontrado'],
  [/no ?mem|PJ_ENOMEM/i, 'memória insuficiente'],
]

/** Contexto em português que o núcleo põe antes do erro ("Falha ao iniciar chamada: ..."). */
const PREFIX = /^(Falha ao [^:]+|Registro falhou|Transferência falhou):\s*/

/** Código sem frase própria: diz o tipo do problema, sem o texto em inglês do servidor. */
function byClass(code: number): string {
  if (code < 400) return `Chamada redirecionada pelo servidor (${code})`
  if (code < 500) return `O servidor recusou o pedido (${code})`
  if (code < 600) return `Erro no servidor (${code})`
  return `Chamada recusada (${code})`
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Frases padrão do SIP que chegam sem o código (ex.: "Request Terminated"). */
const BY_REASON: Record<string, number> = {
  'forbidden': 403, 'unauthorized': 401, 'not found': 404, 'request timeout': 408,
  'temporarily unavailable': 480, 'busy here': 486, 'busy everywhere': 600, 'request terminated': 487,
  'not acceptable here': 488, 'service unavailable': 503, 'server internal error': 500, 'decline': 603,
  'method not allowed': 405, 'not implemented': 501, 'bad gateway': 502, 'server time-out': 504,
  'call/transaction does not exist': 481, 'request pending': 491, 'unsupported media type': 415,
  'proxy authentication required': 407, 'address incomplete': 484, 'does not exist anywhere': 604,
}

export function friendlyError(msg?: string | null): string {
  if (!msg) return ''
  // Código SIP no início da resposta ("486 Busy Here", "Transferência falhou: 501 Not Implemented").
  const p = msg.match(PREFIX)
  const prefix = p?.[1]
  const rest = p ? msg.slice(p[0].length) : msg
  const withPrefix = (t: string) => (prefix ? `${prefix}: ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t)
  const m = msg.match(/(?:^|:\s*)([1-6]\d\d)(?=\s|$)/)
  const code = m ? Number(m[1]) : NaN
  if (BY_CODE[code]) return withPrefix(BY_CODE[code])
  if (code >= 300) return withPrefix(byClass(code))
  const reason = BY_CODE[BY_REASON[rest.trim().toLowerCase()]]
  if (reason) return withPrefix(reason)
  // Só o texto que vem do PJSIP/sistema (após o contexto do núcleo, ou com código PJ_*) é traduzido;
  // mensagens já em português passam intactas.
  const pj = /\((PJ|PJSIP|PJMEDIA|PJSUA|PJNATH)_\w+\)/.test(rest)
  if (!prefix && !pj) return /tempo esgotado|timeout/i.test(msg) ? 'Sem resposta do servidor' : msg
  const hit = BY_TEXT.find(([re]) => re.test(rest))
  if (hit) return prefix ? `${prefix}: ${hit[1]}` : capitalize(hit[1])
  if (pj || /^[\x20-\x7e]+$/.test(rest)) {
    // Sem tradução: não mostra inglês cru (o original vai para o console).
    console.warn('[erro sem tradução]', msg)
    return prefix ?? 'Erro inesperado'
  }
  return msg
}

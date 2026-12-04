/** Traduz códigos SIP para frases curtas em português (o texto original segue nos logs). */
const BY_CODE: Record<number, string> = {
  403: 'Ramal ou senha incorretos',
  401: 'Ramal ou senha incorretos',
  404: 'Número não existe',
  408: 'Sem resposta do servidor',
  480: 'Não atendeu ou está indisponível',
  484: 'Número incompleto',
  486: 'Ocupado',
  487: 'Chamada cancelada',
  488: 'O outro lado não aceitou o áudio',
  500: 'Erro no servidor',
  503: 'Servidor ocupado, tente de novo',
  600: 'Ocupado',
  603: 'Chamada recusada',
}

export function friendlyError(msg?: string | null): string {
  if (!msg) return ''
  const m = msg.match(/\b([1-6]\d\d)\b/)
  const code = m ? Number(m[1]) : NaN
  if (BY_CODE[code]) return BY_CODE[code]
  if (/timeout|tempo esgotado/i.test(msg)) return 'Sem resposta do servidor'
  return msg
}

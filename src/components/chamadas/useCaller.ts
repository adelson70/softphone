import { useEffect, useState } from 'react'
import { useSip } from '../../sip/react/useSip'
import { obterContatoPorNumero } from '../../services/servicoContatos'

/** Nome e número do outro lado da chamada atual (usa a agenda quando houver). */
export function useCaller() {
  const { snapshot } = useSip()
  const incoming = snapshot.callDirection === 'incoming'
  const number = (incoming ? snapshot.incoming?.user || snapshot.incoming?.uri : snapshot.remoteUri) || ''
  const sipName = incoming ? snapshot.incoming?.displayName : undefined
  const [contactName, setContactName] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setContactName(null)
    if (number) {
      obterContatoPorNumero(number)
        .then((c) => alive && setContactName(c?.name ?? null))
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [number])

  const name = contactName || sipName || number || 'Desconhecido'
  return { name, number, showNumber: name !== number && !!number }
}

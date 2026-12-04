import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SipClientSnapshot } from '../types'

type Snap = SipClientSnapshot
type Key = keyof Snap
type Patch = Partial<Snap>

/** Tempo máximo que um valor otimista fica na tela sem confirmação do núcleo. */
const TTL_MS = 4000

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/**
 * Estado otimista sobre o snapshot real do SIP.
 *
 * A UI aplica o resultado esperado na hora do toque. Cada valor otimista sai da tela quando:
 * - o valor real daquele campo muda (confirmou ou o servidor decidiu outra coisa; a verdade vence);
 * - a ação falha (volta ao real);
 * - passam TTL_MS sem resposta.
 */
export function useOptimistic(real: Snap) {
  const [overlay, setOverlay] = useState<Patch>({})
  const realRef = useRef(real)
  realRef.current = real
  // por campo: valor real quando o otimista foi aplicado + token da última ação
  const meta = useRef(new Map<Key, { base: unknown; token: number }>())
  const seq = useRef(0)

  const drop = useCallback((keys: Key[], token?: number) => {
    setOverlay((prev) => {
      let changed = false
      const next = { ...prev }
      for (const k of keys) {
        const m = meta.current.get(k)
        if (token !== undefined && m?.token !== token) continue
        meta.current.delete(k)
        if (k in next) {
          delete next[k]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [])

  // Reconciliação: qualquer mudança real num campo otimista encerra o otimismo dele.
  useEffect(() => {
    const changed = [...meta.current.entries()].filter(([k, m]) => !same(real[k], m.base)).map(([k]) => k)
    if (changed.length) drop(changed)
  }, [real, drop])

  const run = useCallback(
    async <T,>(patch: Patch, action: () => Promise<T> | T): Promise<T> => {
      const token = ++seq.current
      const keys = Object.keys(patch) as Key[]
      for (const k of keys) {
        const prev = meta.current.get(k)
        meta.current.set(k, { base: prev ? prev.base : realRef.current[k], token })
      }
      setOverlay((prev) => ({ ...prev, ...patch }))
      window.setTimeout(() => drop(keys, token), TTL_MS)
      try {
        return await action()
      } catch (e) {
        drop(keys, token)
        throw e
      }
    },
    [drop],
  )

  const view = useMemo<Snap>(() => ({ ...real, ...overlay }), [real, overlay])
  return { view, run }
}

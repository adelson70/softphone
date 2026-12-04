import { isTauri, tauriStorage } from '../platform/tauri'

export async function obterArmazenamento<T = any>(chave: string): Promise<T> {
  if (isTauri()) {
    return (await tauriStorage.get<T>(chave)) as T
  }

  // Fallback (browser / `npm run dev` que roda só o Vite): localStorage
  // Mantém a UI funcionando fora do Electron, mas o softphone SIP deve rodar no Electron.
  if (typeof window !== 'undefined' && window.localStorage) {
    console.warn('[storageService] app nativo indisponível; usando localStorage como fallback (modo browser).')
    const raw = window.localStorage.getItem(chave)
    return (raw ? JSON.parse(raw) : undefined) as T
  }

  throw new Error('Storage indisponível: rode no app (Tauri).')
}

export async function definirArmazenamento(chave: string, valor: any): Promise<void> {
  if (isTauri()) {
    await tauriStorage.set(chave, valor)
    return
  }

  // Fallback (browser / Vite puro)
  if (typeof window !== 'undefined' && window.localStorage) {
    console.warn('[storageService] app nativo indisponível; salvando em localStorage como fallback (modo browser).')
    window.localStorage.setItem(chave, JSON.stringify(valor))
    return
  }

  throw new Error('Storage indisponível: rode no app (Tauri).')
}

export async function limparArmazenamento(): Promise<void> {
  if (isTauri()) {
    await tauriStorage.clear()
    return
  }

  // Fallback (browser)
  if (typeof window !== 'undefined' && window.localStorage) {
    console.warn('[storageService] app nativo indisponível; limpando localStorage (modo browser).')
    window.localStorage.clear()
    return
  }
}

export async function deletarArmazenamento(chave: string): Promise<void> {
  if (isTauri()) {
    await tauriStorage.delete(chave)
    return
  }

  // Fallback (browser)
  if (typeof window !== 'undefined' && window.localStorage) {
    console.warn('[storageService] app nativo indisponível; deletando de localStorage (modo browser).')
    window.localStorage.removeItem(chave)
    return
  }
}

// Aliases para manter compatibilidade durante a transição
export const getStorage = obterArmazenamento
export const setStorage = definirArmazenamento
export const clearStorage = limparArmazenamento
export const deleteStorage = deletarArmazenamento


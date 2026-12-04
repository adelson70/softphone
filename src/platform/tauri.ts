/**
 * Ponte com o núcleo Rust (Tauri 2). Substitui o preload/IPC do Electron.
 */
import { invoke } from '@tauri-apps/api/core'
import { LazyStore } from '@tauri-apps/plugin-store'

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

// Mesmo nome de arquivo/chaves do electron-store para facilitar migração manual.
const store = new LazyStore('softphone-app.json', { defaults: {}, autoSave: 200 })

export const tauriStorage = {
  get: <T = unknown>(key: string) => store.get<T>(key),
  set: (key: string, value: unknown) => store.set(key, value),
  delete: async (key: string) => {
    await store.delete(key)
  },
  clear: () => store.clear(),
}

export function restoreAndFocusWindow(): Promise<void> {
  if (!isTauri()) return Promise.resolve()
  return invoke('window_restore_and_focus')
}

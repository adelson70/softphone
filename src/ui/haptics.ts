/** Vibração curta de confirmação (Android). Silenciosa onde não houver suporte. */
export function tap(ms = 8): void {
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* sem suporte */
  }
}

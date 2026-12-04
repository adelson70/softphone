/**
 * Pilha de "voltar": gavetas abertas se registram aqui. O botão voltar do Android
 * (MainActivity) chama window.__echoBack(); se algo fechou, o app não sai da tela.
 */
const stack: Array<() => void> = []

declare global {
  interface Window {
    __echoBack?: () => boolean
  }
}

window.__echoBack = () => {
  const fn = stack.pop()
  if (!fn) return false
  fn()
  return true
}

export function pushBack(fn: () => void): () => void {
  stack.push(fn)
  return () => {
    const i = stack.lastIndexOf(fn)
    if (i >= 0) stack.splice(i, 1)
  }
}

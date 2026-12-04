import { getAudioContext } from './dtmf'

/** Toca uma sequência de notas curtas (Hz, ms) sintetizadas, sem arquivos. */
export function playNotes(notes: Array<[number, number]>, gain = 0.12, gapMs = 60): void {
  try {
    const ctx = getAudioContext()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    let t = ctx.currentTime + 0.01
    for (const [freq, ms] of notes) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const d = ms / 1000
      // envelope curto para não estalar
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(gain, t + 0.01)
      g.gain.setValueAtTime(gain, t + d - 0.02)
      g.gain.linearRampToValueAtTime(0, t + d)
      osc.connect(g).connect(ctx.destination)
      osc.start(t)
      osc.stop(t + d + 0.02)
      t += d + gapMs / 1000
    }
  } catch {
    /* sem Web Audio */
  }
}

/** Chamada atendida: duas notas subindo. */
export const toneConnected = () => playNotes([[880, 90], [1320, 120]], 0.1)

/** Lembrete de chamada em espera: dois bipes graves. */
export const toneHold = () => playNotes([[440, 140], [440, 140]], 0.08, 120)

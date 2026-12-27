import { run } from "./lib.mjs"
// Decision: does a sound need a short release when its node ends, is stolen or is played again, and how long?
const page = async () => {
  const rate = 48000, rows = []
  for (const hz of [80, 440]) for (const ms of [0, 1, 3, 5, 10, 20, 50]) {
    // Worst case over the phase of the tone.
    let worst = 0
    for (let k = 0; k < 8; k++) {
      const ctx = new OfflineAudioContext(1, rate, rate), s = ctx.createBufferSource(), g = ctx.createGain()
      s.buffer = sine(ctx, hz, 1); s.connect(g).connect(ctx.destination); s.start()
      const at = Math.round((0.5 + k / 8 / hz) * rate) / rate
      if (ms) { g.gain.setValueAtTime(1, at); g.gain.linearRampToValueAtTime(0, at + ms / 1000) }
      s.stop(at + ms / 1000)
      const d = (await ctx.startRendering()).getChannelData(0), n = 4096, o = Math.round((at + ms / 2000) * rate) - n / 2
      for (let f = 2000; f <= 6000; f += 500) { let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n), a = 2 * Math.PI * f * i / rate; re += d[o + i] * w * Math.cos(a); im += d[o + i] * w * Math.sin(a) } worst = Math.max(worst, 2 * Math.hypot(re, im) / (n * 0.42)) }
    }
    rows.push({ hz, fadeMs: ms, "click 2-6 kHz, dB below tone": +db(worst / 0.5).toFixed(1) })
  }
  return { rows }
}
console.table((await run(page)).rows)

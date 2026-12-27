import { run } from "./lib.mjs"
// Decision: read positions once per tick and let the fader of today glide there. Over which time?
const page = async () => {
  const rate = 48000, sec = 2, rows = []
  const drive = async (how, glide, frames) => {
    const ctx = new OfflineAudioContext(1, rate * sec, rate), s = ctx.createBufferSource(); s.buffer = sine(ctx, 440, sec)
    const g = ctx.createGain(), q = g.gain, path = t => 1 - 0.9 * Math.abs(t / sec * 2 - 1); q.value = path(0); s.connect(g).connect(ctx.destination)
    let from = path(0), to = from, start = 0, end = 0
    for (const at of frames) { const t = Math.round(at * rate / 128) * 128 / rate
      ctx.suspend(t).then(() => { const v = path(at)
        if (how === "step") q.setValueAtTime(v, t)
        else { if (t < end) { from = from + (to - from) * (t - start) / (end - start); q.linearRampToValueAtTime(from, t); q.cancelScheduledValues(end) } else { from = to; q.setValueAtTime(from, t) }
          to = v; start = t; end = t + glide; q.linearRampToValueAtTime(v, end) }
        ctx.resume() }) }
    s.start(); return (await ctx.startRendering()).getChannelData(0)
  }
  const spec = d => { let worst = 0; const n = 4096; for (let o = 2048; o + n < d.length - 2048; o += 2048) for (let k = 1000; k <= 8000; k += 187.5) { let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n), a = 2 * Math.PI * k * i / rate; re += d[o + i] * w * Math.cos(a); im += d[o + i] * w * Math.sin(a) } worst = Math.max(worst, 2 * Math.hypot(re, im) / (n * 0.42)) } return +db(worst / 0.5).toFixed(1) }
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const even = hz => { const a = []; for (let t = 1 / hz; t < sec - 0.01; t += 1 / hz) a.push(t); return a }
  const uneven = () => { const a = []; for (let t = 0.0167; t < sec - 0.01; t += 0.008 + rnd() * 0.024) a.push(t); return a }
  const stall = () => even(60).filter(t => t < 0.7 || t > 0.9)
  const sets = { "60 a second": even(60), "uneven, 8 to 32 ms": uneven(), "60 with a stall of 200 ms": stall(), "20 a second": even(20) }
  for (const [name, how, glide] of [["set at once", "step", 0], ["fader, 17 ms", "fader", 1 / 60], ["fader, 30 ms", "fader", 0.03], ["fader, 50 ms", "fader", 0.05]]) {
    const row = { how: name }; for (const [k, f] of Object.entries(sets)) row[k] = spec(await drive(how, glide, f)); rows.push(row) }
  return { rows }
}
console.table((await run(page)).rows)

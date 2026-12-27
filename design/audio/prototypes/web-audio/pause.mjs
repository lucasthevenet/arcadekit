import { run } from "./lib.mjs"
// Decision: can one sound stand still and go on, in step with a twin that stood still with it?
const page = async () => {
  const rate = 48000, rows = []
  const data = noise(Math.round(rate * 0.61)), n = rate * 2
  const render = async build => { const ctx = new OfflineAudioContext(2, n, rate), m = ctx.createChannelMerger(2); m.connect(ctx.destination); await build(ctx, m); const o = await ctx.startRendering(); return [o.getChannelData(0), o.getChannelData(1)] }
  const src = (ctx, m, ch) => { const s = ctx.createBufferSource(); s.buffer = buf(ctx, data); s.loop = true; s.connect(m, 0, ch); return s }
  const pauseAt = Math.round(0.5 * rate), resumeAt = Math.round(1.1 * rate)
  const wanted = i => data[(i - resumeAt + pauseAt) % data.length]
  for (const how of ["stop, then start with an offset", "playbackRate 0"]) {
    const [a, b] = await render((ctx, m) => { for (const ch of [0, 1]) {
      const s = src(ctx, m, ch); s.start()
      if (how.startsWith("stop")) { s.stop(pauseAt / rate); const r = src(ctx, m, ch); r.start(resumeAt / rate, (pauseAt % data.length) / rate) }
      else { s.playbackRate.setValueAtTime(0, pauseAt / rate); s.playbackRate.setValueAtTime(1, resumeAt / rate) } } })
    let twin = 0, off = 0, still = 0
    for (let i = resumeAt + 256; i < n; i++) { twin = Math.max(twin, Math.abs(a[i] - b[i])); off = Math.max(off, Math.abs(a[i] - wanted(i))) }
    for (let i = pauseAt + 256; i < resumeAt - 256; i++) still = Math.max(still, Math.abs(a[i]))
    rows.push({ how, "output while it stands": +still.toFixed(3), "difference from its twin": twin, "difference from where it was": +off.toFixed(5) })
  }
  return { rows }
}
console.table((await run(page)).rows)

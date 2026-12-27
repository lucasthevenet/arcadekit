import { run } from "./lib.mjs"
// Decision: does a tick need a common start time for the sounds it starts, or is start() in one task enough?
const page = async ({ mode, trials, N, gapMs, marginMs }) => {
  const ctx = new AudioContext(); await ctx.resume()
  const { node, take, first } = await rec(ctx, N)
  const merge = ctx.createChannelMerger(N); merge.connect(node)
  const click = buf(ctx, Float32Array.of(1, 0, 0, 0))
  await sleep(200)
  const late = []
  for (let t = 0; t < trials; t++) {
    const at = mode === "none" ? undefined : Math.ceil((ctx.currentTime + marginMs / 1000) * ctx.sampleRate) / ctx.sampleRate
    const wanted = at === undefined ? ctx.currentTime : at
    for (let i = 0; i < N; i++) {
      const s = ctx.createBufferSource(); s.buffer = click; s.connect(merge, 0, i)
      at === undefined ? s.start() : s.start(at)
      if (gapMs && i < N - 1) busy(gapMs)
    }
    late.push(Math.round(wanted * ctx.sampleRate))
    await sleep(35 + Math.random() * 10)
  }
  await sleep(300)
  const ch = take(), f0 = first(), hits = ch.map(c => { const r = []; for (let i = 0; i < c.length; i++) if (c[i] > 0.01) { r.push(i + f0); i += 8 } return r })
  let split = 0, worst = 0, counted = 0, missed = 0, delays = []
  for (let t = 0; t < trials; t++) {
    const at = hits.map(h => h[t]); if (at.some(x => x === undefined)) continue
    counted++
    const d = Math.max(...at) - Math.min(...at); if (d > 0) split++; worst = Math.max(worst, d)
    if (mode !== "none" && Math.max(...at) !== late[t]) missed++
    delays.push((Math.min(...at) - late[t]) / ctx.sampleRate * 1000)
  }
  const base = ctx.baseLatency, out = ctx.outputLatency, rate = ctx.sampleRate; await ctx.close()
  return { mode, gapMs, marginMs, counted, split, worstMs: +(worst / rate * 1000).toFixed(2), missed, delayMs: +median(delays).toFixed(2), base: +(base*1000).toFixed(2), out: +(out*1000).toFixed(2), rate }
}
const rows = []
for (const [mode, gapMs, marginMs] of [["none",0,0],["none",0.5,0],["at",0.5,0],["at",0.5,5],["at",0.5,10],["at",0.5,20],["at",0.5,60]])
  rows.push(await run(page, { mode, trials: 160, N: 4, gapMs, marginMs }))
console.table(rows)

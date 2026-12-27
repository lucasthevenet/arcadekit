import { run } from "./lib.mjs"
// Decision: can a layer that loads late join the others in step, so a group need not wait for its slowest file?
// Also: stop a loop and start it again where it was, so that it can pause.
const page = async () => {
  const ctx = new AudioContext(); await ctx.resume(); const rate = ctx.sampleRate
  const data = noise(Math.round(rate * 0.37) + 1), len = data.length, clip = buf(ctx, data)
  const frame = t => Math.round(t * rate)
  const trial = async (lateMs, how) => {
    const { node, take } = await rec(ctx, 2), merge = ctx.createChannelMerger(2); merge.connect(node)
    const src = ch => { const s = ctx.createBufferSource(); s.buffer = clip; s.loop = true; s.connect(merge, 0, ch); return s }
    const soon = () => Math.ceil((ctx.currentTime + ctx.baseLatency + 0.05) * rate) / rate
    const t0 = soon(), a = src(0); a.start(t0)
    await sleep(lateMs)
    const at = soon(), b = src(1), offset = ((frame(at) - frame(t0)) % len) / rate
    if (how === "samples") b.start(at, offset); else b.start(at, (at - t0) % clip.duration)
    await sleep(900)
    const [x, y] = take(); a.stop(); b.stop(); node.disconnect()
    let from = y.findIndex(v => v !== 0), diff = 0, max = 0, n = 0
    for (let i = from; i < y.length; i++) { const d = Math.abs(x[i] - y[i]); if (d > 0) diff++; max = Math.max(max, d); n++ }
    // Which whole-sample shift fits best
    let best = [Infinity, 0]
    for (let k = -3; k <= 3; k++) { let e = 0; for (let i = from + 10; i < from + 4000; i++) e += Math.abs(x[i + k] - y[i]); if (e < best[0]) best = [e, k] }
    return { how, lateMs, compared: n, different: diff, maxDiff: +max.toPrecision(3), bestShift: best[1] }
  }
  const rows = []
  for (const how of ["samples", "seconds"]) for (const ms of [137, 401, 777, 1503, 2611]) rows.push(await trial(ms, how))
  return { rows }
}
const r = await run(page); console.log(r.version); console.table(r.rows)

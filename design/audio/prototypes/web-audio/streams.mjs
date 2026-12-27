import { run } from "./lib.mjs"
// Were the streams heard at all, how far apart do two begin, and what does a looping stream do at its seam?
const page = async () => {
  const ctx = new AudioContext(); await ctx.resume(); const rows = []
  const pair = async (file, apartMs) => {
    const { node, take } = await rec(ctx, 2), merge = ctx.createChannelMerger(2); merge.connect(node)
    const els = [0, 1].map(ch => { const a = new Audio(file); a.loop = true; const s = ctx.createMediaElementSource(a); const g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = "explicit"; s.connect(g).connect(merge, 0, ch); return { a, s } })
    await Promise.all(els.map(({ a }) => new Promise(r => { a.oncanplaythrough = r; a.load() })))
    els[0].a.play(); if (apartMs) { const t = performance.now(); while (performance.now() - t < apartMs); } els[1].a.play()
    await sleep(700); const [x, y] = take(); els.forEach(({ a, s }) => { a.pause(); s.disconnect() })
    const first = d => d.findIndex(v => Math.abs(v) > 1e-4); const fx = first(x), fy = first(y)
    // Best shift by least difference over a window after both sound.
    const from = Math.max(fx, fy) + 6000, n = 3000; let best = [Infinity, 0]
    for (let k = -4000; k <= 4000; k++) { let e = 0; for (let i = 0; i < n; i += 3) e += (x[from + i] - y[from + i + k]) ** 2; if (e < best[0]) best = [e, k] }
    let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v))
    return { shift: Math.abs(best[1]) / ctx.sampleRate * 1000, peak }
  }
  for (const [file, gap] of [["/turbine.mp3", 0], ["/turbine.mp3", 2], ["/music.mp3", 0], ["/music.mp3", 2]]) { const s = []; let peak = 0; for (let i = 0; i < 10; i++) { const r = await pair(file, gap); s.push(r.shift); peak = Math.max(peak, r.peak) } rows.push({ file, "work between the two play() calls, ms": gap, pairs: s.length, "peak heard": +peak.toFixed(2), "pairs not on one sample": s.filter(v => v > 0).length, "apart ms, median": +median(s).toFixed(2), "largest": +Math.max(...s).toFixed(2) }) }
  return { rows }
}
const r = await run(page, undefined, { "/music.mp3": new URL("../../../../examples/ion-rush/public/music.mp3", import.meta.url), "/turbine.mp3": new URL("../../../../examples/ion-rush/public/turbine.mp3", import.meta.url) }); console.table(r.rows)

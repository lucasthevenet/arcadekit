import { run } from "./lib.mjs"
// Decision A: must we move the one AudioListener, or can each source get its place as seen from a camera?
// Decision B: does a PannerNode with 2D positions pan the way a 2D game needs?
const page = async () => {
  const rate = 48000, n = 4800, data = noise(n)
  const render = async build => { const ctx = new OfflineAudioContext(2, n, rate); const s = ctx.createBufferSource(); s.buffer = buf(ctx, data); await build(ctx, s); s.start(); const o = await ctx.startRendering(); return [o.getChannelData(0), o.getChannelData(1)] }
  const rms = d => Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length)
  const put = (o, x, y, z) => { o.positionX.value = x; o.positionY.value = y; o.positionZ.value = z }
  // A camera at (7, 2, -3), turned by yaw. A source at (12, 1, -9).
  const yaw = 0.7, cam = [7, 2, -3], src = [12, 1, -9], out = {}
  for (const model of ["equalpower", "HRTF"]) {
    const make = ctx => { const p = ctx.createPanner(); p.panningModel = model; p.distanceModel = "inverse"; p.refDistance = 2; return p }
    const world = await render((ctx, s) => { const p = make(ctx); put(p, ...src); const l = ctx.listener; put(l, ...cam); l.forwardX.value = -Math.sin(yaw); l.forwardY.value = 0; l.forwardZ.value = -Math.cos(yaw); s.connect(p).connect(ctx.destination) })
    const d = src.map((v, i) => v - cam[i]), c = Math.cos(-yaw), si = Math.sin(-yaw), rel = [d[0] * c + d[2] * si, d[1], -d[0] * si + d[2] * c]
    const local = await render((ctx, s) => { const p = make(ctx); put(p, ...rel); s.connect(p).connect(ctx.destination) })
    let max = 0; for (let ch = 0; ch < 2; ch++) for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(world[ch][i] - local[ch][i]))
    out[model] = { maxDifference: max, L: rms(world[0]).toFixed(4), R: rms(world[1]).toFixed(4) }
  }
  const rows = []
  for (const x of [-400, -100, -10, -1, 1, 10, 100, 400]) {
    const row = { "x from camera": x }
    for (const [name, z] of [["panner, same plane", 0], ["panner, ear 200 above", -200]]) {
      const [l, r] = await render((ctx, s) => { const p = ctx.createPanner(); p.rolloffFactor = 0; put(p, x, 0, z); s.connect(p).connect(ctx.destination) })
      row[name] = (rms(r) ** 2 / (rms(l) ** 2 + rms(r) ** 2) * 100).toFixed(0) + "% right"
    }
    const [l, r] = await render((ctx, s) => { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, x / 400)); s.connect(p).connect(ctx.destination) })
    row["pan = x / half the view"] = (rms(r) ** 2 / (rms(l) ** 2 + rms(r) ** 2) * 100).toFixed(0) + "% right"
    rows.push(row)
  }
  return { out, rows }
}
const r = await run(page); console.log("world listener against a place seen from the camera"); console.table(r.out); console.table(r.rows)

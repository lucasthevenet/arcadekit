import { run } from "./lib.mjs"
// Decision: is it worth panning ourselves, and can every followed sound be updated for each frame?
const page = async () => {
  const rate = 48000, sec = 10, rows = [], kinds = ["gain", "gain+pan", "PannerNode equalpower", "PannerNode HRTF"]
  const clip = c => buf(c, noise(rate))
  const cost = async (kind, voices) => { const ctx = new OfflineAudioContext(2, rate * sec, rate), b = clip(ctx)
    for (let i = 0; i < voices; i++) { const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; const g = ctx.createGain(); g.gain.value = 0.01; s.connect(g); let end = g
      if (kind === "gain+pan") { const p = ctx.createStereoPanner(); p.pan.value = i / voices; g.connect(p); end = p }
      if (kind.startsWith("PannerNode")) { const p = ctx.createPanner(); p.panningModel = kind.split(" ")[1]; p.positionX.value = i; g.connect(p); end = p }
      end.connect(ctx.destination); s.start() }
    const t = performance.now(), o = await ctx.startRendering(); const ms = performance.now() - t; if (!o.getChannelData(0).some(x => x)) throw new Error("silent"); return ms / (sec * 1000) * 100 }
  const runs = Object.fromEntries(kinds.map(k => [k, []]))
  for (let r = 0; r < 7; r++) for (const k of kinds) runs[k].push(await cost(k, 32))
  for (const k of kinds) rows.push({ "32 voices": k, "% of one core, median": +median(runs[k]).toFixed(2), min: +Math.min(...runs[k]).toFixed(2), max: +Math.max(...runs[k]).toFixed(2) })
  // The main thread: new values for 32 followed sounds in a frame.
  const ctx = new AudioContext(); await ctx.resume(); const nodes = Array.from({ length: 32 }, () => { const s = ctx.createBufferSource(); s.buffer = clip(ctx); s.loop = true; const g = ctx.createGain(), p = ctx.createStereoPanner(); g.gain.value = 0; s.connect(g).connect(p).connect(ctx.destination); s.start(); return [g.gain, p.pan] })
  const frames = []; for (let f = 0; f < 300; f++) { const t = performance.now(), now = ctx.currentTime; for (const [g, p] of nodes) { g.setTargetAtTime(Math.random() * 0.01, now, 0.015); p.setTargetAtTime(Math.random(), now, 0.015) } frames.push(performance.now() - t); await sleep(4) }
  return { rows, main: { "ms per frame for 32 sounds, median": +median(frames).toFixed(3), max: +Math.max(...frames).toFixed(3) } }
}
const r = await run(page); console.table(r.rows); console.log(r.main)

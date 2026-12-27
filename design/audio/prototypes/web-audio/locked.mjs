import { run } from "./lib.mjs"
// Decision: what may start while the browser holds the device back?
const page = async () => {
  const ctx = new AudioContext(); await ctx.resume(); const { node, take } = await rec(ctx, 1)
  await sleep(200); await ctx.suspend(); await sleep(50)
  const before = ctx.currentTime, blip = sine(ctx, 1000, 0.1, 0.1), ends = []
  for (let i = 0; i < 12; i++) { const s = ctx.createBufferSource(); s.buffer = blip; s.connect(node); s.onended = () => ends.push(performance.now()); s.start(); await sleep(60) }
  await sleep(1500)
  const endedWhileLocked = ends.length, moved = ctx.currentTime - before
  await ctx.resume(); await sleep(500)
  const [d] = take(); let peak = 0; for (const x of d) peak = Math.max(peak, Math.abs(x))
  return { oneShots: 12, "played over ms": 720, "clock moved while suspended": moved, endedWhileLocked, "peak at resume (one blip is 0.1)": +peak.toFixed(2), "ended after resume": ends.length }
}
console.log(await run(page))

import { run } from "./lib.mjs"
// Decision: what do the clips of ion-rush cost, and does a long track stay a stream?
const names = ["music", "turbine", "signal", "rush", "impact"]
const page = async names => {
  const ctx = new AudioContext(); await ctx.resume(); const rows = []
  for (const n of names) { const runs = []; let b, bytes; for (let i = 0; i < 5; i++) { const data = await (await fetch("/" + n + ".mp3")).arrayBuffer(); bytes = data.byteLength; const t = performance.now(); b = await ctx.decodeAudioData(data); runs.push(performance.now() - t) }
    rows.push({ file: n, "file kB": Math.round(bytes / 1000), seconds: +b.duration.toFixed(2), channels: b.numberOfChannels, "decoded MB": +(b.length * b.numberOfChannels * 4 / 1e6).toFixed(1), "decode ms, median of 5": +median(runs).toFixed(1) }) }
  return { rows }
}
const r = await run(page, names, Object.fromEntries(names.map(n => ["/" + n + ".mp3", new URL("../../../../examples/ion-rush/public/" + n + ".mp3", import.meta.url)]))); console.table(r.rows)

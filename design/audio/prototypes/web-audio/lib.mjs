// Throwaway. Runs one page function in real Chromium, with a realtime AudioContext and a recorder worklet.
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
const require = createRequire(import.meta.url)
const { chromium } = require("playwright")
const recorder = `registerProcessor("rec", class extends AudioWorkletProcessor {
  process([input]) { if (input.length) this.port.postMessage({ at: currentFrame, data: input.map(c => c.slice()) }); return true } })`
export const helpers = `
const sleep = ms => new Promise(r => setTimeout(r, ms))
const busy = ms => { const t = performance.now(); while (performance.now() - t < ms); }
const noise = n => { let s = 1; return Float32Array.from({ length: n }, () => { s = Math.imul(s, 48271) >>> 0; return ((s >>> 16) - 32768) / 40000 }) }
const buf = (ctx, d) => { const b = ctx.createBuffer(1, d.length, ctx.sampleRate); b.copyToChannel(d, 0); return b }
const sine = (ctx, hz, sec, amp = 0.5) => buf(ctx, Float32Array.from({ length: Math.round(ctx.sampleRate * sec) }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / ctx.sampleRate)))
const rec = async (ctx, channels) => {
  await ctx.audioWorklet.addModule("/rec.js")
  const node = new AudioWorkletNode(ctx, "rec", { channelCount: channels, channelCountMode: "explicit", channelInterpretation: "discrete" })
  const out = Array.from({ length: channels }, () => []); let first
  node.port.onmessage = ({ data }) => { first ??= data.at; data.data.forEach((c, i) => out[i].push(c)) }
  node.connect(ctx.destination)
  return { node, first: () => first, take: () => out.map(cs => { const n = cs.reduce((a, c) => a + c.length, 0), f = new Float32Array(n); let o = 0; for (const c of cs) { f.set(c, o); o += c.length } return f }) }
}
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1]
const db = x => 20 * Math.log10(Math.max(x, 1e-12))
`
export async function run(fn, args = {}, files = {}) {
  const server = createServer(async (q, r) => {
    const path = q.url.split("?")[0]
    if (path === "/rec.js") return r.setHeader("content-type", "text/javascript").end(recorder)
    if (files[path]) {
      const body = await readFile(files[path]); r.setHeader("accept-ranges", "bytes")
      const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? "")
      r.setHeader("content-type", "audio/mpeg")
      if (m) { const a = +m[1], b = m[2] ? +m[2] : body.length - 1; r.writeHead(206, { "content-range": `bytes ${a}-${b}/${body.length}` }); return r.end(body.subarray(a, b + 1)) }
      return r.end(body)
    }
    r.setHeader("content-type", "text/html").end("<!doctype html><body>x</body>")
  }).listen(0)
  await new Promise(r => server.once("listening", r))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    const page = await browser.newPage()
    page.on("pageerror", e => console.error("PAGE", e.message))
    await page.goto(`http://localhost:${server.address().port}/`)
    await page.mouse.click(5, 5)
    const version = browser.version()
    const out = await page.evaluate(`(async (args) => { ${helpers}; return (${fn})(args) })(${JSON.stringify(args)})`)
    return { version, ...out }
  } finally { await browser.close(); server.close() }
}

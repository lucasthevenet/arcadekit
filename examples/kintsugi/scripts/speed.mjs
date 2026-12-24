// Measures how long one frame of a frozen moment takes, as fast as the machine can draw it.
//
//   GPU=1 node scripts/speed.mjs                             the whole scene in each round, at several sizes
//   GPU=1 node scripts/speed.mjs --size 1920x1080 --scale 1 "solo=0" "solo=1"
//
// --size WxH[,WxH]   output sizes        --scale 0.55,1    traced pixels per output pixel
// --seconds 2        time per row, after as long to warm up
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { graphicsCard, launch } from "./browser.mjs"

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf("--" + name)
  return i < 0 ? fallback : args.splice(i, 2)[1]
}
const sizes = flag("size", "1280x720,1920x1080,2560x1440").split(",").map(size => size.split("x").map(Number))
const scales = flag("scale", "0.55,1").split(",")
const span = Number(flag("seconds", 2)) * 1000
const queries = args.length ? args : ["round=0", "round=1", "round=2"]

const root = fileURLToPath(new URL("..", import.meta.url))
const server = await createServer({ root, logLevel: "error", server: { port: 0, host: "127.0.0.1", hmr: false, watch: null } })
await server.listen()
const browser = await launch({ uncapped: true })
let broken = ""
try {
  for (const [width, height] of sizes) {
    const tab = await browser.newPage({ viewport: { width, height } })
    tab.on("pageerror", e => { broken ||= e.message })
    await tab.goto(server.resolvedUrls.local[0] + "lab.html?" + queries[0])
    const card = await tab.evaluate(async () => {
      const { vendor, architecture, description } = (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }))?.info ?? {}
      return [vendor, architecture, description].filter(Boolean).join(" ") || "no WebGPU adapter"
    })
    console.log(`${width}x${height} on ${card}${graphicsCard ? "" : " (software)"}`)
    for (const scale of scales) {
      for (const query of queries) {
        await tab.evaluate(q => window.lab ? window.lab.go(q) : undefined, `${query}&scale=${scale}`)
        await tab.waitForFunction(() => window.lab?.error || window.lab?.drawn > 3, null, { timeout: 55_000 })
        broken ||= await tab.evaluate(() => window.lab.error)
        if (broken) throw new Error(broken.slice(0, 2000))
        // The time between frames is the time of the slowest part, once the queue of the graphics card is full.
        const times = await tab.evaluate(async span => {
          const frame = () => new Promise(requestAnimationFrame)
          const run = async until => {
            const times = []
            let last = await frame()
            while (performance.now() < until) {
              const now = await frame()
              times.push(now - last)
              last = now
            }
            return times
          }
          await run(performance.now() + span)
          return (await run(performance.now() + span)).sort((a, b) => a - b)
        }, span)
        const mean = times.reduce((sum, ms) => sum + ms, 0) / times.length
        const slow = times[Math.floor(times.length * 0.99)]
        console.log(`  scale ${scale}  ${query.padEnd(24)} ${mean.toFixed(2)} ms  ${(1000 / mean).toFixed(0)} fps  slowest 1%: ${slow.toFixed(2)} ms`)
      }
    }
    await tab.close()
  }
} catch (e) {
  broken ||= String(e)
  console.log(broken)
} finally {
  await browser.close()
  await server.close()
}
process.exit(broken ? 1 : 0)

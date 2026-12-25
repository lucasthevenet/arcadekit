// Plays the real page in headless Chromium: node scripts/play.mjs out-prefix [--size 640x360] [--seconds 40] step ...
// A step is a key to tap (`Enter`), a key to hold for some milliseconds (`KeyD:600`), `wait:500`,
// `frames:3` (which is the better wait on a slow machine), `click:Text` or `shot`.
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { launch, steady } from "./browser.mjs"

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf("--" + name)
  return i < 0 ? fallback : args.splice(i, 2)[1]
}
const [width, height] = flag("size", "640x360").split("x").map(Number)
const patience = Number(flag("seconds", 50)) * 1000
const query = flag("query", "")
// Device pixels per CSS pixel. Use 2 for a picture people will look at.
const density = Number(flag("density", 1))
const [prefix = "play", ...steps] = args
const root = fileURLToPath(new URL("..", import.meta.url))
const server = await createServer({ root, logLevel: "error", server: { port: 0, host: "127.0.0.1", hmr: false, watch: null } })
await server.listen()
const browser = await launch()
let failed = false
const complain = text => { failed = true; console.log(text.slice(0, 1500)) }
try {
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: density })
  const still = await steady(tab)
  tab.on("console", m => { if (m.type() === "error" && !m.text().includes("404")) complain(m.text()) })
  tab.on("pageerror", e => complain(e.message))
  await tab.goto(server.resolvedUrls.local[0] + "?" + query)
  const began = Date.now()
  while (!failed && !(await tab.evaluate(() => window.kintsugi?.drawn > 3))) {
    if (Date.now() - began > patience) throw new Error("Nothing was drawn in time")
    await tab.waitForTimeout(100)
  }
  if (failed) throw new Error("The page failed to start")
  console.log(`Drawing after ${((Date.now() - began) / 1000).toFixed(1)} s`)
  let shots = 0
  for (const step of steps) {
    const [name, value] = step.split(/:(.*)/s)
    if (name === "shot") await still(`${prefix}-${shots++}.png`)
    else if (name === "wait") await tab.waitForTimeout(Number(value))
    else if (name === "frames") {
      const until = await tab.evaluate(more => window.kintsugi.drawn + more, Number(value))
      await tab.waitForFunction(n => window.kintsugi.drawn >= n, until, { polling: 100, timeout: patience })
    }
    else if (name === "click") await tab.getByText(value, { exact: false }).first().dispatchEvent("click", { bubbles: true })
    else await tab.keyboard.press(name, { delay: Number(value ?? 60) })
  }
  console.log(JSON.stringify(await tab.evaluate(() => window.kintsugi)), "screen:", await tab.evaluate(() => document.querySelector("main")?.dataset.screen))
} catch (e) {
  complain(String(e))
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)

// Does the first key that starts a race of ion-rush also start its music? The real game, built from main.
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
const { chromium } = createRequire(import.meta.url)("playwright")
// Build it first: pnpm --filter @arcadekit/ion-rush exec vite build --base=./ --outDir /tmp/ion-rush
const built = pathToFileURL((process.argv[2] ?? "/tmp/ion-rush") + "/")
const types = { js: "text/javascript", css: "text/css", html: "text/html", svg: "image/svg+xml", mp3: "audio/mpeg" }
const server = createServer(async (q, r) => { const path = q.url === "/" ? "/index.html" : q.url.split("?")[0]; try { const body = await readFile(new URL("." + path, built)); r.setHeader("content-type", types[path.split(".").pop()] ?? "application/octet-stream").end(body) } catch { r.writeHead(404).end() } }).listen(0)
await new Promise(r => server.once("listening", r))
const rows = []
for (const how of ["Enter as the first gesture", "a click as the first gesture", "a key before it, then Enter"]) for (let i = 0; i < (how.startsWith("Enter") ? 6 : 3); i++) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } }), logs = []
  page.on("console", m => { if (/audio|suspend/i.test(m.text())) logs.push(m.text().replace(/\s+/g, " ").slice(0, 160)) })
  await page.addInitScript(() => {
    // This headless browser never locks a device. A new context therefore starts suspended by hand, as one does for a player.
    const Real = AudioContext; window.loops = 0
    window.AudioContext = class extends Real { constructor(...a) { super(...a); void this.suspend() } }
    const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function(...a) { if (this.loop) window.loops++; return start.apply(this, a) }
  })
  await page.goto("http://localhost:" + server.address().port + "/"); await page.getByRole("button", { name: "Start race" }).waitFor({ timeout: 20000 }); await page.waitForTimeout(500)
  if (how.startsWith("a click")) await page.getByRole("button", { name: "Start race" }).click({ delay: 60 })
  else { if (how.startsWith("a key")) { await page.keyboard.press("KeyZ"); await page.waitForTimeout(200) } await page.keyboard.press("Enter", { delay: 60 }) }
  await page.waitForTimeout(3000)
  rows.push({ how, "loops started in 3 s, of 2": await page.evaluate(() => window.loops), logged: logs[0] ?? "" }); await browser.close()
}
server.close(); console.table(rows)

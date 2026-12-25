// Usage: node bench/shot.mjs out.png "s=300&v=24&tuck=1&gap=12" [width] [height] [film frames]
// Options: course s u v vu steer tuck slide side carve strain sway fallen, the same with `rival.` in front (the rival
// shows with gap=metres), cars=[{"id":1,"s":330,"u":-1.88,"v":14,"direction":-1,"paint":0,"brake":0}], props=[...],
// warm=frames drawn before the picture, share=resolution share, fps, hide=plants,sea,... to leave parts of the world out.
import { createServer } from "vite"
import { chromium } from "playwright"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const [out = "shot.png", query = "", width = "960", height = "540", film = "0"] = process.argv.slice(2)
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const server = await createServer({ root, logLevel: "error", cacheDir: mkdtempSync(join(tmpdir(), "vite-")), server: { port: 0, hmr: false, watch: null } })
await server.listen()
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  args: [
    "--enable-unsafe-webgpu",
    "--enable-unsafe-swiftshader",
    "--enable-features=Vulkan,UseSkiaRenderer",
    "--use-vulkan=swiftshader",
    "--use-angle=swiftshader"
  ]
})
let failed = false
try {
  const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } })
  page.on("console", message => {
    if (message.type() === "error" || message.type() === "warning") {
      failed = true
      console.error(message.text())
    }
  })
  const broken = new Promise((_, reject) => page.on("pageerror", reject))
  broken.catch(() => {})
  page.setDefaultTimeout(60000)
  const { port } = server.httpServer.address()
  await page.goto(`http://localhost:${port}/bench/index.html?${query}`)
  await Promise.race([broken, page.waitForFunction("window.bench")])
  const frames = Number(film)
  if (frames) {
    const folder = mkdtempSync(join(tmpdir(), "film-"))
    for (let i = 0; i < frames; i++) {
      await page.evaluate(time => window.bench.draw(time), i / 60)
      await page.screenshot({ path: join(folder, `${String(i).padStart(4, "0")}.png`) })
    }
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "60", "-i", join(folder, "%04d.png"), "-pix_fmt", "yuv420p", out])
    rmSync(folder, { recursive: true })
  } else await page.screenshot({ path: out })
  for (const error of await page.evaluate("window.bench.errors")) console.error(error)
} catch (error) {
  failed = true
  console.error(String(error))
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)

// Usage: node bench/shot.mjs out.png "s=300&v=24&tuck=1&gap=12" [width] [height] [film frames]
// Several moments with | between them come out of one load, as out.png, out.2.png, out.3.png and so on.
// Options: course s u v vu steer tuck slide side carve strain sway fallen finished, the same with `rival.` in front
// (the rival shows with gap=metres), props=[...],
// cars=[{"id":1,"s":330,"u":-1.88,"v":14,"direction":-1,"paint":0,"brake":0}],
// eye=2,1,-3&target=0,.7,0&fov=.7 to look from somewhere else (metres to the player's right, up, ahead; radians),
// warm=frames drawn before the picture, share=resolution share, fps, hide=plants,sea,... to leave parts out.
import { createServer } from "vite"
import { chromium } from "playwright"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const [out = "shot.png", query = "", width = "960", height = "540", film = "0"] = process.argv.slice(2)
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const server = await createServer({
  root,
  logLevel: "error",
  cacheDir: mkdtempSync(join(tmpdir(), "vite-")),
  server: { port: 0, hmr: false, watch: null }
})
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
  page.setDefaultTimeout(400000)
  const { port } = server.httpServer.address()
  const [first, ...more] = query.split("|")
  await page.goto(`http://localhost:${port}/bench/index.html?${first}`)
  await Promise.race([broken, page.waitForFunction("window.bench")])
  const frames = Number(film)
  if (frames) {
    const folder = mkdtempSync(join(tmpdir(), "film-"))
    for (let i = 0; i < frames; i++) {
      await page.evaluate(time => window.bench.draw(time), i / 60)
      await page.screenshot({ path: join(folder, `${String(i).padStart(4, "0")}.png`) })
    }
    const frames = ["-framerate", "60", "-i", join(folder, "%04d.png")]
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...frames, "-pix_fmt", "yuv420p", out])
    rmSync(folder, { recursive: true })
  } else await page.screenshot({ path: out })
  for (const [i, moment] of more.entries()) {
    await page.evaluate(options => window.bench.show(options), moment)
    await page.screenshot({ path: out.replace(/(\.\w+)$/, `.${i + 2}$1`) })
  }
  for (const error of await page.evaluate("window.bench.errors")) console.error(error)
} catch (error) {
  failed = true
  console.error(String(error))
} finally {
  await browser.close()
  await server.close()
}
process.exit(failed ? 1 : 0)

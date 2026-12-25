import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite"

const software = [
  "--enable-unsafe-webgpu",
  "--enable-unsafe-swiftshader",
  "--enable-features=Vulkan,UseSkiaRenderer",
  "--use-vulkan=swiftshader",
  "--use-angle=swiftshader"
]
// Without this flag Chrome rounds what the graphics card measured to a tenth of a millisecond.
const hardware = ["--enable-unsafe-webgpu", "--enable-webgpu-developer-features"]

/** Chrome on Windows says at every start that it ignores `powerPreference`. Nothing is wrong with the page. */
const harmless = /powerPreference option is currently ignored/

/**
 * Open the bench page, hand it to `work`, and exit with 1 if the page complained.
 * GPU=real uses the Chrome of this machine and its graphics card. Without it a software renderer draws, anywhere.
 */
export async function open(query, [width, height], work) {
  const real = process.env.GPU === "real"
  const cacheDir = mkdtempSync(join(tmpdir(), "vite-"))
  const server = await createServer({
    root: dirname(dirname(fileURLToPath(import.meta.url))),
    logLevel: "error",
    cacheDir,
    server: { port: 0, hmr: false, watch: null }
  })
  await server.listen()
  const browser = await chromium.launch(
    real
      ? { channel: "chrome", args: hardware }
      : { executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: software }
  )
  let failed = false
  try {
    const page = await browser.newPage({ viewport: { width, height } })
    page.on("console", message => {
      if (harmless.test(message.text())) return
      if (message.type() === "error" || message.type() === "warning") {
        failed = true
        console.error(message.text())
      }
    })
    const broken = new Promise((_, reject) => page.on("pageerror", reject))
    broken.catch(() => {})
    page.setDefaultTimeout(400000)
    const { port } = server.httpServer.address()
    await page.goto(`http://localhost:${port}/bench/index.html?${query}`)
    await Promise.race([broken, page.waitForFunction("window.bench")])
    await work(page)
    for (const error of await page.evaluate("window.bench.errors")) console.error(error)
  } catch (error) {
    failed = true
    console.error(String(error))
  } finally {
    await browser.close()
    await server.close()
    rmSync(cacheDir, { recursive: true, force: true })
  }
  process.exit(failed ? 1 : 0)
}

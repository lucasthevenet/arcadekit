import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  // Chromium on Linux needs a Vulkan-backed compositor to present SwiftShader WebGPU surfaces.
  args: [
    "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu",
    ...(process.platform === "linux" ? [
      "--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader",
      "--use-angle=swiftshader"
    ] : [])
  ]
})
try {
  const bundles = new Map()
  for (const name of ["Pixi", "Three", "Vgpu"]) {
    const entry = name === "Vgpu" ? "test/vgpu.browser.ts" : "test/pixi-three.browser.ts"
    if (!bundles.has(entry)) {
      const bundle = await build({ entryPoints: [entry], bundle: true, write: false, globalName: "checks" })
      bundles.set(entry, bundle.outputFiles[0].text)
    }
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    page.on("console", message => {
      if (message.type() === "error" || /INVALID_OPERATION|INVALID_VALUE/.test(message.text())) errors.push(message.text())
    })
    // WebGPU and Web Crypto require a secure context. Serve a local document without network I/O.
    await page.route("http://localhost/**", route => route.fulfill({ contentType: "text/html", body: "<body></body>" }))
    await page.goto("http://localhost/")
    await page.addScriptTag({ content: bundles.get(entry) })
    const deadline = setTimeout(() => page.close(), 30000)
    const result = await page.evaluate(name => checks.run(name), name).finally(() => clearTimeout(deadline))
    assert.deepEqual(errors, [])
    console.log(name, result)
    await page.close()
  }
} finally {
  await browser.close()
}

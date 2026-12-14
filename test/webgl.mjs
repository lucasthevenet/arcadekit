import { strict as assert } from "node:assert"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const bundle = await build({
  entryPoints: ["test/pixi-three.browser.ts"], bundle: true, write: false, globalName: "checks"
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"]
})
try {
  for (const name of ["Pixi", "Three"]) {
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    page.on("console", message => {
      if (message.type() === "error" || /INVALID_OPERATION|INVALID_VALUE/.test(message.text())) errors.push(message.text())
    })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const deadline = setTimeout(() => page.close(), 30000)
    const result = await page.evaluate(name => checks.run(name), name).finally(() => clearTimeout(deadline))
    assert.deepEqual(errors, [])
    console.log(name, result)
    await page.close()
  }
} finally {
  await browser.close()
}

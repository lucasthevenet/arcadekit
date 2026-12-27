/** Open one of the pages here in Chromium and print what it measures: `node run.mjs device` or `node run.mjs nodes`. */
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite"

const name = process.argv[2] ?? "device"
const root = fileURLToPath(new URL(".", import.meta.url)), repository = fileURLToPath(new URL("../../..", import.meta.url))
const server = await createServer({
  root, configFile: false, logLevel: "error", appType: "mpa", cacheDir: `${repository}/node_modules/.vite-audio`,
  // It would reload the page when it finds a package to bundle, and the first run would be another one than the second.
  optimizeDeps: { noDiscovery: true }, server: { fs: { allow: [repository] }, hmr: false, ws: false }
})
await server.listen()
const executablePath = process.env.CHROMIUM_PATH
// No flag about autoplay: a page is locked until the player does something, as it is for everybody.
const browser = await chromium.launch(executablePath ? { executablePath } : {})
console.log(`Chromium ${browser.version()}\n`)
const tab = await browser.newPage()
const done = new Promise((resolve, reject) => {
  tab.on("pageerror", reject)
  tab.on("console", message => {
    const text = message.text()
    if (text === "CLICK") void tab.mouse.click(5, 5)
    else if (text === "KEY") void tab.keyboard.press("Enter")
    else if (text === "DONE") resolve()
    else if (text === "FAILED") reject(new Error("Not as designed"))
    else if (text.startsWith('["')) {
      const [name, value] = JSON.parse(text)
      console.log(`${name}\n    ${typeof value === "string" ? value : Object.entries(value).map(([key, value]) => `${key}: ${value}`).join(", ")}`)
    }
  })
})
await tab.goto(`http://localhost:${server.httpServer.address().port}/${name}.html`)
await done.finally(() => Promise.all([browser.close(), server.close()]))

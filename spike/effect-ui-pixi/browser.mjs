// The repo's Playwright may not match the preinstalled browsers. Fall back to the global install.
import { createRequire } from "node:module"
import { execSync } from "node:child_process"

export async function launch() {
  const local = await import("playwright")
  try {
    return await local.chromium.launch()
  } catch {
    const root = execSync("npm root -g").toString().trim()
    const { chromium } = createRequire(root + "/")("playwright")
    return chromium.launch()
  }
}

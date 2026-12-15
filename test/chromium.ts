import { existsSync } from "node:fs"
import { chromium } from "playwright"

// Use the full Chromium binary for WebGPU, including on machines without a headless shell.
const bundled = chromium.executablePath()
export const chromiumPath = process.env.CHROMIUM_PATH ??
  (existsSync(bundled) || !existsSync("/usr/bin/chromium") ? bundled : "/usr/bin/chromium")

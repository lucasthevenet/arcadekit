import { existsSync } from "node:fs"
import { chromium } from "playwright"

// Use the full Chromium binary for WebGPU, including on machines without a headless shell.
const bundled = chromium.executablePath()
export const chromiumPath = process.env.CHROMIUM_PATH ??
  (existsSync(bundled) || !existsSync("/usr/bin/chromium") ? bundled : "/usr/bin/chromium")

/** Draws WebGPU without a graphics card. On Linux, Chromium needs a Vulkan compositor for SwiftShader surfaces. */
export const softwareWebGPU = [
  "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu",
  ...(process.platform === "linux" ? [
    "--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader", "--use-angle=swiftshader"
  ] : [])
]

import { existsSync } from "node:fs"
import { chromium } from "playwright"

const installed = "/opt/pw-browsers/chromium"
/** Chromium with software WebGPU, including canvas surfaces on Linux. */
export const launch = () =>
  chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? (existsSync(installed) ? installed : undefined),
    args: [
      "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu", "--enable-features=Vulkan,UseSkiaRenderer",
      "--use-vulkan=swiftshader", "--use-angle=swiftshader"
    ]
  })

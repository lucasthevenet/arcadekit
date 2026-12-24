import { existsSync } from "node:fs"
import { chromium } from "playwright"

const installed = "/opt/pw-browsers/chromium"
/** `GPU=1` draws with this computer's graphics card, in the Chrome that is installed. */
export const graphicsCard = Boolean(process.env.GPU)

/**
 * Chromium with software WebGPU, including canvas surfaces on Linux, or Chrome on a graphics card.
 * `uncapped` draws as fast as the machine can, to measure it.
 */
export const launch = ({ uncapped = false } = {}) =>
  chromium.launch({
    ...(graphicsCard ? { channel: "chrome" } : { executablePath: process.env.CHROMIUM_PATH ?? (existsSync(installed) ? installed : undefined) }),
    args: [
      ...(graphicsCard ? ["--enable-gpu"] : [
        "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu", "--enable-features=Vulkan,UseSkiaRenderer",
        "--use-vulkan=swiftshader", "--use-angle=swiftshader"
      ]),
      ...(uncapped ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : [])
    ]
  })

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

/**
 * Call it before the page loads. A frame then waits until the graphics queue has drawn the last one, and `still` holds
 * the page while a picture is taken. A slow renderer would otherwise keep the screenshot waiting behind its frames.
 *
 * The lab stops by itself after `frames`. Every frame aims elsewhere between the pixels, so only pictures of the same
 * frame can be compared.
 */
export async function steady(tab, frames = Infinity) {
  await tab.addInitScript(frames => {
    const adapter = window.GPUAdapter?.prototype
    const request = adapter?.requestDevice
    if (request) adapter.requestDevice = async function (...given) {
      return window.device = await request.apply(this, given)
    }
    const frame = window.requestAnimationFrame.bind(window)
    const settled = () => window.device?.queue.onSubmittedWorkDone()
    let held
    const next = callback => frame(async time => {
      await settled()
      if (window.lab?.drawn >= frames) held ??= []
      if (held) held.push(callback)
      else callback(time)
    })
    window.requestAnimationFrame = callback => next(callback)
    window.hold = async () => {
      held ??= []
      await settled()
    }
    window.release = () => {
      const waiting = held ?? []
      held = undefined
      waiting.forEach(next)
    }
  }, frames === Infinity ? undefined : frames)
  return async path => {
    await tab.evaluate(() => window.hold())
    await tab.screenshot({ path, animations: "allow" })
    await tab.evaluate(() => window.release())
  }
}

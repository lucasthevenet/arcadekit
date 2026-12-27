import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"
import { chromiumPath } from "./test/chromium.ts"

/**
 * All pages of one Chromium draw with the same graphics process, and with SwiftShader they mostly wait for it. So the
 * tests that draw the most have two browsers of their own, and any other test runs in a third.
 */
const drawing = {
  "browser-gpu": ["gpu", "gpu-images", "gpu-errors", "gpu-effects", "gpu-rows"],
  "browser-renderers": ["renderers", "fill", "draw2d-gpu", "lighting", "vgpu", "gpu-cost"]
}
const files = (names: readonly string[]) => names.map(name => `test/browser/${name}.test.ts`)

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      {
        // Files of a worker share its modules, because importing them again took longer than most tests. A test undoes
        // what it changes outside its own file.
        test: {
          name: "unit", include: ["test/*.test.ts", "examples/*/test/*.test.ts"], testTimeout: 10_000,
          isolate: false, maxWorkers: "100%"
        }
      },
      {
        optimizeDeps: { include: ["@effect/vitest", "effect/Equal", "effect/SchemaGetter", "effect/ui", "effect/ui/html", "effect/Duration", "effect/Random", "effect/Arbitrary", "@arcadekit/pixi > pixi.js", "@arcadekit/pixi > pixi.js/html-source"] },
        test: {
          name: "browser",
          include: ["test/browser/*.test.ts"],
          testTimeout: 30_000,
          sequence: { groupOrder: 1 },
          browser: {
            enabled: true,
            headless: true,
            ui: false,
            screenshotFailures: false,
            viewport: { width: 780, height: 800 },
            provider: playwright({
              launchOptions: {
                executablePath: chromiumPath,
                // On Linux, Chromium needs a Vulkan compositor for SwiftShader WebGPU surfaces.
                args: [
                  "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu",
                  ...(process.platform === "linux" ? [
                    "--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader",
                    "--use-angle=swiftshader"
                  ] : [])
                ]
              }
            }),
            instances: [
              { browser: "chromium", name: "browser-pages", exclude: files(Object.values(drawing).flat()) },
              ...Object.entries(drawing).map(([name, names]) => ({ browser: "chromium" as const, name, include: files(names) }))
            ]
          }
        }
      },
      {
        test: {
          name: "e2e", include: ["test/*.e2e.mjs"], testTimeout: 60_000,
          isolate: false, sequence: { groupOrder: 2 },
          // Games draw in software here. Four at once on a CI runner take no less time in total, and the slowest test
          // comes close to its timeout.
          maxWorkers: process.env.CI ? 2 : 4
        }
      },
      {
        test: {
          name: "validation", include: ["test/*.validation.mjs"],
          fileParallelism: false, sequence: { groupOrder: 3 }
        }
      }
    ]
  }
})

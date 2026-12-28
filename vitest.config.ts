import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"
import { chromiumPath } from "./packages/arcadekit/test/chromium.ts"

/**
 * All pages of one Chromium draw with the same graphics process, and with SwiftShader they mostly wait for it. So the
 * tests that draw the most have two browsers of their own, and any other test runs in a third.
 */
const drawing = {
  "browser-gpu": ["packages/gpu/test/browser/gpu*.test.ts"],
  "browser-renderers": [
    "test/browser/{renderers,fill,gpu-cost}.test.ts", "packages/gpu/test/browser/draw2d-gpu.test.ts",
    "packages/three/test/browser/lighting.test.ts", "packages/vgpu/test/browser/vgpu.test.ts"
  ]
}
/** The packages and the examples hold their own tests. The root holds those that compare or combine packages. */
const tests = (name: string) => [`{packages,examples}/*/test/${name}`, `test/${name}`]

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      {
        // Files of a worker share its modules, because importing them again took longer than most tests. A test undoes
        // what it changes outside its own file.
        test: {
          name: "unit", include: tests("*.test.ts"), testTimeout: 10_000,
          isolate: false, maxWorkers: "100%"
        }
      },
      {
        optimizeDeps: { include: ["@effect/vitest", "effect/Equal", "effect/SchemaGetter", "effect/ui", "effect/ui/html", "effect/Duration", "effect/Logger", "effect/Random", "effect/References", "effect/Arbitrary", "@arcadekit/pixi > pixi.js", "@arcadekit/pixi > pixi.js/html-source"] },
        test: {
          name: "browser",
          include: tests("browser/*.test.ts"),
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
              { browser: "chromium", name: "browser-pages", exclude: Object.values(drawing).flat() },
              ...Object.entries(drawing).map(([name, include]) => ({ browser: "chromium" as const, name, include }))
            ]
          }
        }
      },
      {
        test: {
          name: "e2e", include: tests("*.e2e.mjs"), testTimeout: 60_000,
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

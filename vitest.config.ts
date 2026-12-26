import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"
import { chromiumPath } from "./test/chromium.ts"

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      { test: { name: "unit", include: ["test/*.test.ts", "examples/*/test/*.test.ts"], testTimeout: 10_000 } },
      {
        optimizeDeps: { include: ["@effect/vitest", "effect/Equal", "effect/SchemaGetter", "effect/ui", "effect/ui/html", "effect/Duration", "effect/Random", "effect/Arbitrary", "@arcadekit/pixi > pixi.js", "@arcadekit/pixi > pixi.js/html-source"] },
        test: {
          name: "browser",
          include: ["test/browser/*.test.ts"],
          testTimeout: 30_000,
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
            instances: [{ browser: "chromium", name: "browser" }]
          }
        }
      },
      {
        test: {
          name: "e2e", include: ["test/*.e2e.mjs"], testTimeout: 60_000,
          fileParallelism: false, sequence: { groupOrder: 1 }
        }
      },
      {
        test: {
          name: "validation", include: ["test/*.validation.mjs"],
          fileParallelism: false, sequence: { groupOrder: 2 }
        }
      }
    ]
  }
})

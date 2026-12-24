import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"
import { chromiumPath, softwareWebGPU } from "./test/chromium.ts"

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      { test: { name: "unit", include: ["test/*.test.ts", "examples/*/test/*.test.ts"], testTimeout: 10_000 } },
      {
        // The shaders of its picture go through the game's own Vite plugin.
        extends: "./examples/kintsugi/vite.config.ts",
        root: "./examples/kintsugi",
        test: { name: "kintsugi-gpu", include: ["test/gpu/*.test.ts"], testTimeout: 30_000, maxWorkers: 4 }
      },
      {
        optimizeDeps: { include: ["@effect/vitest", "effect/Equal", "effect/SchemaGetter", "effect/ui", "effect/ui/html"] },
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
              launchOptions: { executablePath: chromiumPath, args: softwareWebGPU }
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

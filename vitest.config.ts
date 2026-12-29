import { fileURLToPath } from "node:url"
import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"
import { chromiumPath } from "./packages/arcadekit/test/chromium.ts"

/**
 * All pages of one Chromium draw with the same graphics process, and with SwiftShader they mostly wait for it. So the
 * tests that draw the most have two browsers of their own. So do those that measure the card, because without a timer
 * they would measure the draws of other files too, and what waits for the first click on a page, because a click in any
 * file before it would count. Any other test runs in a fifth.
 */
const apart = {
  "browser-sound": ["packages/arcadekit/test/browser/audio-sound.test.ts"],
  "browser-cost": ["test/browser/gpu-cost.test.ts"],
  "browser-gpu": ["packages/gpu/test/browser/gpu*.test.ts"],
  "browser-renderers": [
    "test/browser/{renderers,fill}.test.ts", "packages/gpu/test/browser/draw2d-gpu.test.ts",
    "packages/three/test/browser/lighting.test.ts", "packages/vgpu/test/browser/vgpu.test.ts"
  ]
}
/**
 * Every machine draws with SwiftShader, the graphics card in software that Chromium brings along. So a test meets the same
 * limits and about the same speed here and on CI. `CARD=real` takes the card of this computer instead.
 */
const card = process.env.CARD === "real" ? [] : [
  "--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader",
  // On Linux, Chromium needs a Vulkan compositor for SwiftShader WebGPU surfaces.
  ...(process.platform === "linux" ? ["--enable-features=Vulkan,UseSkiaRenderer", "--use-vulkan=swiftshader"] : [])
]
/** The packages hold their own tests. The root holds those that compare or combine packages. */
const tests = (name: string) => [`packages/*/test/${name}`, `test/${name}`]

/** The files with a 3D test. */
const solids = ["compound", "constraints", "hull", "mesh", "node-bodies", "physics3d", "slide", "surfaces", "time-scale"]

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
        // The 3D tests of the Rapier package, once more with Jolt. `pnpm test:jolt` leaves out two: one counts the objects of
        // Rapier's JavaScript, and the other names its version. `adapter.test.ts` has the rest of both.
        resolve: { alias: { "@arcadekit/rapier/3d": fileURLToPath(new URL("packages/jolt/test/as-rapier.ts", import.meta.url)) } },
        test: {
          name: "jolt", testTimeout: 10_000, isolate: false, maxWorkers: "100%",
          include: ["packages/jolt/test/*.test.ts", `packages/rapier/test/{${solids.join()}}.test.ts`]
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
                // Sound goes nowhere, as on CI. What a real device plays, and when it starts, differs between computers.
                args: ["--enable-unsafe-swiftshader", "--enable-unsafe-webgpu", "--disable-audio-output", ...card]
              }
            }),
            instances: [
              { browser: "chromium", name: "browser-pages", exclude: Object.values(apart).flat() },
              ...Object.entries(apart).map(([name, include]) => ({ browser: "chromium" as const, name, include })),
              // Once more on a card that has no more than WebGPU promises.
              { browser: "chromium", name: "browser-gpu-weak", include: apart["browser-gpu"], provide: { card: "weak" } }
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

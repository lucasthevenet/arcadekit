/**
 * The conformance suite of the scene tick, run against two kernels: the small model in `scene-kernel-model`, and the
 * kernel the package ships. Both must pass every check.
 */
import { describe, it } from "vitest"
import { checks } from "./scene-kernel-model/checks.ts"
import { type KernelDriver, modelDriver } from "./scene-kernel-model/driver.ts"
import { productionDriver } from "./scene-kernel.production.ts"

const drivers: readonly (readonly [name: string, driver: KernelDriver])[] = [
  ["model", modelDriver],
  ["production", productionDriver]
]

for (const [kernel, driver] of drivers) {
  describe(`scene kernel conformance (${kernel})`, () => {
    for (const { name, run } of checks) it(name, () => run(driver))
  })
}

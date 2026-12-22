/**
 * The conformance suite of `design/rendering-api/DESIGN.md`, run against both kernels: the model that is the
 * specification, and the kernel the package ships. The check names are the contract between the two.
 */
import { describe, it } from "vitest"
import { checks } from "../design/rendering-api/model/checks.ts"
import { type KernelDriver, modelDriver } from "../design/rendering-api/model/driver.ts"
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

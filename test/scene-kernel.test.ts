/**
 * The conformance suite of `design/rendering-api/DESIGN.md`, run against the model kernel.
 * Phase 2 of the plan runs the same checks against the production kernel through a second driver.
 */
import { describe, it } from "vitest"
import { checks } from "../design/rendering-api/model/checks.ts"
import { modelDriver } from "../design/rendering-api/model/driver.ts"

describe("scene kernel conformance", () => {
  for (const { name, run } of checks) it(name, () => run(modelDriver))
})

/**
 * The conformance suite under Node, which is what `sabotage.ts` reads.
 * node --experimental-strip-types design/rendering-api/model/run.ts
 */
import { checks } from "./checks.ts"
import { modelDriver } from "./driver.ts"

let failed = 0
for (const { name, run } of checks) {
  try {
    run(modelDriver)
    console.log(`ok   ${name}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${name}: ${(error as Error).message}`)
  }
}
if (failed > 0) throw new Error(`${failed} checks failed`)

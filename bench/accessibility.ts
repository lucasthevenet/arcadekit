import assert from "node:assert/strict"
import { words } from "../packages/arcadekit/test/fixtures/accessibility/accessibility.ts"
const lang = words("ar")
let chars = 0
const start = performance.now()
for (let i = 0; i < 50_000; i++) chars += lang.text("score", { n: i }).length
assert.ok(chars > 100_000)
console.log({ messages: 50000, ms: performance.now() - start })

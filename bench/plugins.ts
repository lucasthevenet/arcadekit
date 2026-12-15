import assert from "node:assert/strict"
import { Plugin } from "arcadekit/plugins"
const definitions = Array.from({ length: 100 }, (_, i) =>
  Plugin.define({ id: "plugin" + i, version: 1, requires: i === 0 ? {} : { ["plugin" + (i - 1)]: 1 } }))
const start = performance.now()
const plan = Plugin.assemble(definitions)
for (let i = 0; i < 200; i++) assert.equal(Plugin.assemble(definitions.reverse()).build, plan.build)
console.log({ plugins: 100, assemblies: 200, ms: performance.now() - start })

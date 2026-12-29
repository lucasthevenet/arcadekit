import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { build } from "esbuild"

// Keep the large WASM peer external so we can inspect which solvers a browser bundler would resolve.
async function graph(entry: string) {
  const { metafile } = await build({
    stdin: { contents: `export * from "${entry}"`, resolveDir: process.cwd() },
    platform: "browser", format: "esm", bundle: true, write: false, metafile: true,
    external: ["effect", "@dimforge/*"]
  })
  return metafile.inputs
}

/** Rapier is a peer, and Jolt is a file of its package. */
const isSolver = (path: string) => path.startsWith("@dimforge/") || path.endsWith("/wasm/jolt.js")

/** Follow dynamic imports as well as the initial graph. */
async function solvers(entry: string) {
  const imports = Object.values(await graph(entry)).flatMap(input => input.imports)
  return [...new Set(imports.map(i => i.path).filter(isSolver))]
}

/** Every module that loads with the entry point, before any code runs. */
async function initial(entry: string) {
  const inputs = await graph(entry)
  const reached = new Set(["<stdin>"])
  for (const path of reached) {
    for (const { kind, path: next } of inputs[path]?.imports ?? []) if (kind === "import-statement") reached.add(next)
  }
  return [...reached]
}

const layers = { "@arcadekit/rapier/2d": "@dimforge/rapier2d-compat", "@arcadekit/jolt/2d": "packages/jolt/wasm/jolt.js", "@arcadekit/jolt/3d": "packages/jolt/wasm/jolt.js" }

it("core physics entry points are independent of both solvers", async () => {
  for (const entry of ["arcadekit/physics", "arcadekit/physics/2d", "arcadekit/physics/3d"]) {
    assert.deepEqual(await solvers(entry), [], entry)
  }
})

it("each layer only needs its own solver", async () => {
  for (const [entry, solver] of Object.entries(layers)) assert.deepEqual(await solvers(entry), [solver])
})

it("importing a layer leaves its solver for the program to load", async () => {
  for (const entry of Object.keys(layers)) {
    const modules = await initial(entry)
    assert.ok(modules.some(path => /\/(Rapier2D|Jolt2D|Jolt3D)\.js$/.test(path)), "follows the entry point")
    assert.deepEqual(modules.filter(isSolver), [], entry)
  }
})

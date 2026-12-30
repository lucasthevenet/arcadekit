import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { build } from "esbuild"

async function graph(entry: string) {
  const { metafile } = await build({
    stdin: { contents: `export * from "${entry}"`, resolveDir: process.cwd() },
    platform: "browser", format: "esm", bundle: true, write: false, metafile: true,
    external: ["effect"]
  })
  return metafile.inputs
}

const isSolver = (path: string) => path.endsWith("/wasm/jolt.js")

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

const layers = ["@arcadekit/jolt/2d", "@arcadekit/jolt/3d"]

it("core physics entry points are independent of the solver", async () => {
  for (const entry of ["arcadekit/physics", "arcadekit/physics/2d", "arcadekit/physics/3d"]) {
    assert.deepEqual(await solvers(entry), [], entry)
  }
})

it("a layer needs its solver and no other package", async () => {
  for (const entry of layers) assert.deepEqual(await solvers(entry), ["packages/jolt/wasm/jolt.js"])
})

it("importing a layer leaves its solver for the program to load", async () => {
  for (const entry of layers) {
    const modules = await initial(entry)
    assert.ok(modules.some(path => /\/Jolt[23]D\.js$/.test(path)), "follows the entry point")
    assert.deepEqual(modules.filter(isSolver), [], entry)
  }
})

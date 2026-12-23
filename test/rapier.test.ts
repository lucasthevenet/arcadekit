import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { build } from "esbuild"

// Keep the large WASM peers external so we can inspect which solvers a browser bundler would resolve.
async function graph(entry: string) {
  const { metafile } = await build({
    stdin: { contents: `export * from "${entry}"`, resolveDir: process.cwd() },
    platform: "browser", format: "esm", bundle: true, write: false, metafile: true,
    external: ["effect", "@dimforge/*"]
  })
  return metafile.inputs
}

const isSolver = (path: string) => path.startsWith("@dimforge/")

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

it("core physics entry points are independent of both Rapier solvers", async () => {
  for (const entry of ["arcadekit/physics", "arcadekit/physics/2d", "arcadekit/physics/3d"]) {
    assert.deepEqual(await solvers(entry), [], entry)
  }
})

it("each Rapier entry point only needs the matching optional peer", async () => {
  for (const dimension of ["2d", "3d"]) {
    assert.deepEqual(await solvers(`@arcadekit/rapier/${dimension}`), [`@dimforge/rapier${dimension}-compat`])
  }
})

it("importing a Rapier entry point leaves its solver for a definition to load", async () => {
  for (const dimension of ["2d", "3d"]) {
    const modules = await initial(`@arcadekit/rapier/${dimension}`)
    assert.ok(modules.some(path => path.endsWith(`Rapier${dimension.toUpperCase()}.js`)), "follows the entry point")
    assert.deepEqual(modules.filter(isSolver), [], dimension)
  }
})

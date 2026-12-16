import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { build } from "esbuild"

// Follow dynamic imports as well as the initial graph. Keep the large WASM peers
// external so we can inspect which solvers a browser bundler would resolve.
async function solvers(entry: string) {
  const { metafile } = await build({
    stdin: { contents: `export * from "${entry}"`, resolveDir: process.cwd() },
    platform: "browser", format: "esm", bundle: true, write: false, metafile: true,
    external: ["effect", "@dimforge/*"]
  })
  const imports = Object.values(metafile.inputs).flatMap(input => input.imports)
  return [...new Set(imports.map(i => i.path).filter(path => path.startsWith("@dimforge/")))]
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

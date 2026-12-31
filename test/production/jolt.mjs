import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"
import { matrix } from "./matrix.mjs"

const expected = JSON.parse(await readFile("packages/jolt/test/matches.json", "utf8"))
const bundle = await build({ entryPoints: ["packages/jolt/test/matches.ts"], bundle: true, write: false, minify: true, globalName: "jolt" })

matrix({
  name: "jolt",
  files: new Map([
    ["/", { type: "text/html", body: '<script src="/jolt.js"></script>' }],
    ["/jolt.js", { type: "text/javascript", body: bundle.outputFiles[0].contents }]
  ]),
  async run({ page, origin }) {
    await page.goto(origin)
    const found = await page.evaluate(() => jolt.matches())
    assert.deepEqual(found, expected)
    return { summary: `${found["3d"].length} matches of Jolt in space, ${found["2d"].length} in the plane and ${found.land.length} on land with the bytes and answers of Node` }
  }
})

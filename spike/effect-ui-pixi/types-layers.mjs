// Throwaway spike, round 4: show that each @ts-expect-error in types-layers.ts fails for its own reason.
// Strips the directives, compiles the copy, and checks the errors land on exactly the directed lines.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const source = (await readFile(join(here, "types-layers.ts"), "utf8")).split("\n")
const expected = new Map()
const lines = []
for (const line of source) {
  const directive = line.match(/\/\/ @ts-expect-error (.*)$/)
  if (directive) expected.set(lines.length + 1, directive[1])
  else lines.push(line)
}
const copy = join(here, "types-layers.unchecked.ts")
const config = join(here, "tsconfig.unchecked.json")
await writeFile(copy, lines.join("\n"))
await writeFile(config, JSON.stringify({ extends: "./tsconfig.json", include: ["types-layers.unchecked.ts"] }))
let output = ""
try {
  execFileSync("npx", ["tsc", "-p", config, "--pretty", "false"], { cwd: join(here, "../.."), encoding: "utf8" })
} catch (error) {
  output = error.stdout
} finally {
  await rm(copy)
  await rm(config)
}
const errors = new Map()
for (const match of output.matchAll(/types-layers\.unchecked\.ts\((\d+),\d+\): error (TS\d+): (.*)/g)) {
  const line = Number(match[1])
  // A failed placement can also fail the layer around it, on the same line. Keep every error, innermost last.
  errors.set(line, [...errors.get(line) ?? [], `${match[2]} ${match[3]}`])
}
for (const [line, reason] of expected) {
  console.log(`${reason}\n  ${lines[line - 1].trim()}\n  ${(errors.get(line) ?? ["NO ERROR"]).join("\n  ")}\n`)
}
assert.deepEqual([...errors.keys()].sort((a, b) => a - b), [...expected.keys()], "errors and directives are on different lines")
console.log(`${expected.size} directives, ${errors.size} errors, all on the directed lines`)

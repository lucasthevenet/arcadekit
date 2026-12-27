// Type checks the examples of DESIGN.md against the stub types, and holds its table of names to what the modules export.
// Run `pnpm run build:core` before it. Nothing of this is part of the library.
import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..")
const read = file => readFileSync(join(here, file), "utf8")
const doc = read("DESIGN.md")
const report = (what, list) => {
  if (!list.length) return
  process.exitCode = 1
  console.log(`${what}: ${list.join(", ")}`)
}

// The blocks with one name are one program.
const programs = new Map()
for (const [, name, code] of doc.matchAll(/<!-- check: (\S+) -->\n```ts\n([\s\S]*?)```/g)) {
  const file = `${name}.ts`
  programs.set(file, (programs.get(file) ?? "") + code)
}
assert.deepEqual([...programs.keys()].sort(), ["cave.ts", "hoard.ts", "land.ts", "turret.ts"])

const work = mkdtempSync(join(here, ".check-"))
try {
  for (const [file, code] of programs) writeFileSync(join(work, file), code)
  writeFileSync(join(work, "tsconfig.json"), JSON.stringify({
    extends: join(root, "tsconfig.json"),
    compilerOptions: {
      composite: false, noEmit: true, noUnusedLocals: false, noUnusedParameters: false,
      paths: Object.fromEntries(["level", "spatial"].map(name => [`arcadekit/${name}`, [join(here, "stub", `arcadekit-${name}.d.ts`)]]))
    },
    files: [...programs.keys(), join(here, "refused.ts")], references: []
  }))
  const { status, stdout } = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", work], { encoding: "utf8" })
  console.log(`games: tsc ${status === 0 ? "passes" : "fails"} on ${[...programs.keys()].join(", ")}`)
  if (status !== 0) report("errors", [stdout])
} finally {
  rmSync(work, { recursive: true })
}
console.log(`refused.ts: ${read("refused.ts").match(/^\/\/ @ts-expect-error/gm).length} mistakes, and tsc reports each one`)

// Every export of today has its row, and every name in the second column exists.
const exportsOf = (folder, index) => [...read(`${folder}/${index}`).matchAll(/export \* as (\w+) from "\.\/(\w+)\.js"/g)]
  .flatMap(([, module, file]) => {
    const text = read(`${folder}/${file}.d.ts`)
    const own = [...text.matchAll(/^export (?:declare )?(?:const|function|class|type|interface) (\w+)/gm)].map(([, name]) => name)
    const passed = [...text.matchAll(/^export (?:type )?\{([^}]+)\}/gm)]
      .flatMap(([, names]) => names.split(",").map(name => name.trim().replace(/^type /, "")))
    return [...new Set([...own, ...passed])].filter(Boolean).map(name => `${module}.${name}`)
  })
const dist = "../../packages/arcadekit/dist"
const today = ["level", "spatial"].flatMap(name => exportsOf(`${dist}/${name}`, "index.d.ts"))
const planned = ["level", "spatial"].flatMap(name => exportsOf("stub", `arcadekit-${name}.d.ts`))
const rows = doc.split("### Old name to new name")[1].split("\n### ")[0].split("\n").filter(line => /^\| (`|None \|)/.test(line))
const names = column => new Set(rows.flatMap(row =>
  [...row.split(" | ")[column].matchAll(/`((?:Level|Partition|Region|Spatial[23]D|Transform[23]D)\.\w+)/g)].map(([, name]) => name)))
const from = names(0), to = names(1)
console.log(`names: ${today.length} exports today, ${from.size} in the table. ${planned.length} exports planned, ${to.size} in the table`)
report("no row", today.filter(name => !from.has(name)))
report("not an export today", [...from].filter(name => !today.includes(name)))
report("planned without a row", planned.filter(name => !to.has(name)))
report("not planned", [...to].filter(name => !planned.includes(name)))

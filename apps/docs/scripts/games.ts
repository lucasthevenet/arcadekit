import { copyFileSync, mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { games } from "../src/games.ts"

const output = resolve("public/play")
process.chdir("../..")
for (const [id] of games) {
  await import(`../../../examples/${id}/play-${id}.mjs`)
  const dir = resolve(output, id)
  mkdirSync(dir, { recursive: true })
  copyFileSync(`dist/${id}.html`, resolve(dir, "index.html"))
}

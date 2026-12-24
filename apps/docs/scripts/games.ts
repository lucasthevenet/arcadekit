import { execFileSync } from "node:child_process"
import { cpSync, rmSync } from "node:fs"
import { resolve } from "node:path"
import { games } from "../src/games.ts"

const output = resolve("public/play")
rmSync(output, { force: true, recursive: true })
for (const [id] of games) {
  const cwd = resolve("../../examples", id)
  execFileSync("pnpm", ["run", "build"], { cwd, stdio: "inherit" })
  cpSync(resolve(cwd, "dist"), resolve(output, id), { recursive: true })
}

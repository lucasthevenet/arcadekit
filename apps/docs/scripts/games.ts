import { execSync } from "node:child_process"
import { cpSync, rmSync } from "node:fs"
import { resolve } from "node:path"
import { games } from "../src/games.ts"

const output = resolve("public/play")
// Drop builds of games that have left the list.
rmSync(output, { recursive: true, force: true })
for (const { id } of games) {
  const project = resolve("../../examples", id)
  execSync("pnpm run build", { cwd: project, stdio: "inherit" })
  cpSync(resolve(project, "dist"), resolve(output, id), { recursive: true })
}

import { readFile, writeFile } from "node:fs/promises"
import { prepareShader } from "@vgpu/wgsl/prepare"

const shader = prepareShader(await readFile("src/quads.wgsl", "utf8"), "quads.wgsl")
await writeFile("dist/shader.js", `export default ${JSON.stringify(shader)}\n`)

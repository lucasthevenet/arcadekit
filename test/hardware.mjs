import { readFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { parseArgs } from "node:util"
import { buildId, checkDevice } from "./production/evidence.ts"

const options = { desktop: { type: "string" }, android: { type: "string" }, ios: { type: "string" } }
const { values } = parseArgs({ options })
if (!existsSync("dist/validation.html")) {
  console.error("Build the test page first with npm run example:validation.")
  process.exit(1)
}
const build = buildId(await readFile("dist/validation.html", "utf8"))
for (const platform of Object.keys(options)) {
  const file = values[platform]
  if (!file) {
    console.error("Missing manual report. Supply --" + platform + " <path.json>")
    process.exitCode = 1
    continue
  }
  try {
    const evidence = JSON.parse(await readFile(file, "utf8"))
    const result = checkDevice(evidence, build, platform)
    console.log("PASS", platform, build, result.total.ticks, "ticks in", result.seconds, "seconds")
  } catch (error) {
    console.error("FAIL", platform, error.message)
    process.exitCode = 1
  }
}

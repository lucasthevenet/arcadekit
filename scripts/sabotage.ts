/// <reference types="node" />
/**
 * Break one rule of the package at a time and confirm that a check fails.
 *
 * Every edit is applied in place and taken back in a `finally`, so a run that throws leaves the tree as it found it. A
 * run that is killed does not: `--check` then names the rule whose text is missing. Each entry script holds the rules
 * of one layer and passes them here.
 *
 *   --only <text>   the rules whose name contains the text
 *   --from <text>   the first rule whose name contains the text, and every rule after it
 *   --check         only confirm that every edit still matches its source, which takes no time
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"

interface Part {
  /** Relative to the package's `src`, or to the repository when it starts with `./`. */
  readonly file: string
  readonly edits: readonly (readonly [from: string, to: string])[]
}

export interface Sabotage extends Part {
  readonly rule: string
  /** The start of the title of the check that must fail. */
  readonly breaks: string
  /** A rule that takes two files at once to break. */
  readonly also?: Part
  /** The check runs in a real browser, over the layer's `pages`. */
  readonly page?: true
}

interface Checked {
  readonly ancestorTitles: readonly string[]
  readonly title: string
  readonly status: string
}

export interface Layer {
  readonly name: string
  readonly rules: readonly Sabotage[]
  readonly suites: readonly string[]
  readonly pages?: readonly string[]
  /** Which checks of the suites count. All of them by default. */
  readonly keep?: (file: string, check: Checked) => boolean
}

interface Outcome {
  readonly failed: readonly string[]
  readonly passed: readonly string[]
  readonly error?: string
}

const root = dirname(import.meta.dirname)
const pathOf = (file: string) => join(root, file.startsWith("./") ? "" : "packages/arcadekit/src", file)
const partsOf = (rule: Sabotage): readonly Part[] => [rule, ...(rule.also ? [rule.also] : [])]
const once = (source: string, text: string) => source.split(text).length === 2

const build = () =>
  spawnSync("pnpm", ["--filter", "arcadekit", "run", "build"], { cwd: root, encoding: "utf8", timeout: 300_000 })

export function sabotage(layer: Layer) {
  const { values } = parseArgs({
    options: { only: { type: "string" }, from: { type: "string" }, check: { type: "boolean" } }
  })
  const first = values.from === undefined ? 0 : layer.rules.findIndex(it => it.rule.includes(values.from!))
  if (first < 0) throw new Error(`No rule matches ${values.from}`)
  const chosen = layer.rules.slice(first).filter(it => it.rule.includes(values.only ?? ""))
  if (chosen.length === 0) throw new Error("No rule was chosen")

  const stale = chosen.filter(rule => partsOf(rule).some(({ file, edits }) => {
    const source = readFileSync(pathOf(file), "utf8")
    return edits.some(([from]) => !once(source, from))
  }))
  for (const { rule, file } of stale) console.log(`STALE ${rule} (${file})`)
  if (stale.length > 0) throw new Error(`${stale.length} rules no longer match their source`)
  if (values.check) return console.log(`${chosen.length} ${layer.name} rules match their sources`)

  const report = join(root, `node_modules/.cache/sabotage-${layer.name}.json`)
  mkdirSync(dirname(report), { recursive: true })

  /** Build the package, then read which checks failed. A build error is reported, never ignored. */
  function run(page: boolean): Outcome {
    const built = build()
    if (built.status !== 0) return { failed: [], passed: [], error: `build failed\n${built.stdout}${built.stderr}` }
    writeFileSync(report, "")
    const tested = spawnSync("pnpm", [
      "exec", "vitest", "run", "--project", page ? "browser" : "unit", ...(page ? layer.pages ?? [] : layer.suites),
      "--reporter=json", `--outputFile=${report}`
    ], { cwd: root, encoding: "utf8", timeout: 600_000 })
    let results: { readonly testResults: readonly { readonly name: string; readonly assertionResults: readonly Checked[] }[] }
    try {
      results = JSON.parse(readFileSync(report, "utf8"))
    } catch {
      return { failed: [], passed: [], error: `no report\n${tested.stdout}${tested.stderr}` }
    }
    const checks = results.testResults.flatMap(file =>
      file.assertionResults.filter(check => layer.keep?.(file.name, check) ?? true))
    return {
      failed: checks.filter(check => check.status !== "passed").map(check => check.title),
      passed: checks.filter(check => check.status === "passed").map(check => check.title)
    }
  }

  for (const page of new Set(chosen.map(it => it.page === true))) {
    const healthy = run(page)
    if (healthy.error) throw new Error(`The unbroken package does not run: ${healthy.error}`)
    if (healthy.failed.length > 0) throw new Error(`The unbroken package fails: ${healthy.failed.join(", ")}`)
    if (healthy.passed.length === 0) throw new Error("The suites reported no checks")
    console.log(`${healthy.passed.length} ${layer.name} checks pass ${page ? "in a browser " : ""}before any sabotage\n`)
  }

  let missed = 0
  try {
    for (const it of chosen) {
      const originals = new Map(partsOf(it).map(({ file }) => [pathOf(file), readFileSync(pathOf(file), "utf8")]))
      try {
        for (const { file, edits } of partsOf(it)) {
          let source = readFileSync(pathOf(file), "utf8")
          for (const [from, to] of edits) {
            if (!once(source, from)) throw new Error(`"${it.rule}" no longer matches ${file}: ${from}`)
            source = source.replace(from, () => to)
          }
          writeFileSync(pathOf(file), source)
        }
        const { failed, error } = run(it.page === true)
        if (error) {
          missed++
          console.log(`BROKEN ${it.rule} could not be checked: ${error}`)
          continue
        }
        const hit = failed.find(title => title.startsWith(it.breaks))
        if (!hit) missed++
        console.log(
          `${hit ? "caught" : "MISSED"} ${it.rule}\n         ${hit ?? "expected: " + it.breaks}` +
          `${failed.length > 1 ? ` (and ${failed.length - 1} more)` : ""}`
        )
      } finally {
        for (const [target, original] of originals) writeFileSync(target, original)
      }
    }
  } finally {
    // The sources are back, so leave a matching build behind however the run ended.
    build()
  }
  if (missed > 0) throw new Error(`${missed} rules were not caught`)
  console.log(`\n${chosen.length} rules broken, ${chosen.length} caught`)
}

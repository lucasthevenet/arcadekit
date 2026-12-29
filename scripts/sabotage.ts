/// <reference types="node" />
/**
 * Break one rule of the package at a time and confirm that a check fails.
 *
 * Every edit is applied in place and taken back in a `finally`, so a run that throws leaves the tree as it found it. A
 * run that is killed does not: `--check` then names the rule whose text is missing. Each entry script holds the rules
 * of one layer and passes them here. All suites of the layer run once before anything is broken, and after that only the
 * files that hold the check a rule names.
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
  readonly title: string
  readonly status: string
}

export interface Layer {
  readonly name: string
  readonly rules: readonly Sabotage[]
  readonly suites: readonly string[]
  /** The packages to build for each rule, as filters of pnpm. That is `arcadekit` alone without it. */
  readonly builds?: readonly string[]
  readonly pages?: readonly string[]
}

interface Outcome {
  readonly failed: readonly string[]
  readonly passed: readonly { readonly file: string; readonly title: string }[]
  readonly error?: string
}

const root = dirname(import.meta.dirname)
const pathOf = (file: string) => join(root, file.startsWith("./") ? "" : "packages/arcadekit/src", file)
const partsOf = (rule: Sabotage): readonly Part[] => [rule, ...(rule.also ? [rule.also] : [])]
const once = (source: string, text: string) => source.split(text).length === 2

export function sabotage(layer: Layer) {
  const build = () =>
    spawnSync("pnpm", [...(layer.builds ?? ["arcadekit"]).flatMap(name => ["--filter", name]), "run", "build"], { cwd: root, encoding: "utf8", timeout: 300_000 })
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
  function run(page: boolean, files: readonly string[]): Outcome {
    const built = build()
    if (built.status !== 0) return { failed: [], passed: [], error: `build failed\n${built.stdout}${built.stderr}` }
    writeFileSync(report, "")
    const tested = spawnSync("pnpm", [
      "exec", "vitest", "run", "--project", page ? "browser" : "unit", ...files,
      "--reporter=json", `--outputFile=${report}`
    ], { cwd: root, encoding: "utf8", timeout: 600_000 })
    let results: { readonly testResults: readonly { readonly name: string; readonly assertionResults: readonly Checked[] }[] }
    try {
      results = JSON.parse(readFileSync(report, "utf8"))
    } catch {
      return { failed: [], passed: [], error: `no report\n${tested.stdout}${tested.stderr}` }
    }
    const checks = results.testResults.flatMap(({ name: file, assertionResults }) =>
      assertionResults.map(({ title, status }) => ({ file, title, status })))
    return {
      failed: checks.filter(check => check.status !== "passed").map(check => check.title),
      passed: checks.filter(check => check.status === "passed")
    }
  }

  /** The files that hold the check each rule names. */
  const holding = new Map<Sabotage, readonly string[]>()

  for (const page of new Set(chosen.map(it => it.page === true))) {
    const healthy = run(page, page ? layer.pages ?? [] : layer.suites)
    if (healthy.error) throw new Error(`The unbroken package does not run: ${healthy.error}`)
    if (healthy.failed.length > 0) throw new Error(`The unbroken package fails: ${healthy.failed.join(", ")}`)
    if (healthy.passed.length === 0) throw new Error("The suites reported no checks")
    for (const it of chosen.filter(it => (it.page === true) === page)) {
      const files = new Set(healthy.passed.filter(({ title }) => title.startsWith(it.breaks)).map(({ file }) => file))
      if (files.size === 0) throw new Error(`"${it.rule}" names a check that does not exist: ${it.breaks}`)
      holding.set(it, [...files])
    }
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
        const { failed, error } = run(it.page === true, holding.get(it)!)
        if (error) {
          missed++
          console.log(`BROKEN ${it.rule} could not be checked: ${error}`)
          continue
        }
        const hit = failed.find(title => title.startsWith(it.breaks))
        if (!hit) missed++
        console.log(hit
          ? `caught ${it.rule}\n         ${hit}${failed.length > 1 ? ` (and ${failed.length - 1} more)` : ""}`
          : `MISSED ${it.rule}\n         expected: ${it.breaks}\n         failed: ${failed.join("; ") || "nothing"}`)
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

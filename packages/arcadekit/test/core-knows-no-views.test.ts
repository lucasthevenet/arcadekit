/**
 * `arcadekit/replication` stands on the core, and the core stands without it. A game that hides nothing loads none of it,
 * and a change in the core never has to think of it.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { expect, it } from "vitest"

const packages = resolve(import.meta.dirname, "../.."), core = join(packages, "arcadekit/src"), views = join(core, "replication")
/** Every module that this text imports or exports from, types included. */
const named = (text: string) =>
  [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map(([, name]) => name!)
const sources = readdirSync(packages).flatMap(name => {
  const src = join(packages, name, "src")
  try {
    return readdirSync(src, { recursive: true, encoding: "utf8" }).filter(file => /\.tsx?$/.test(file)).map(file => join(src, file))
  } catch {
    return []
  }
})
const reaches = (file: string) => named(readFileSync(file, "utf8")).some(name =>
  name.startsWith(".") ? resolve(file, "..", name).startsWith(views) : name === "arcadekit/replication")

it("only the replication module itself imports replication", () => {
  const inside = sources.filter(file => file.startsWith(views + "/"))
  // The check finds imports where there are some.
  expect(inside.filter(reaches).length).toBeGreaterThan(3)
  expect(sources.length).toBeGreaterThan(200)
  expect(sources.filter(file => !inside.includes(file) && reaches(file)).map(file => relative(packages, file))).toEqual([])
})

/** The modules of this folder that a file needs once the types are gone, and what those need in turn. */
const loads = (start: string) => {
  const found = new Set<string>()
  const visit = (file: string) => {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
    for (const [, what, name] of text.matchAll(/^(?:import|export) (?!type )(?:(\{[^}]*\}|\* as \w+) from )?"(\.[^"]+)"/gm)) {
      // One that takes nothing but types is gone as well.
      if (what?.startsWith("{") && what.slice(1, -1).split(",").every(one => one.trim().startsWith("type "))) continue
      const next = resolve(file, "..", name!.replace(/\.js$/, ".ts"))
      if (!next.startsWith(resolve(start, "..")) || found.has(next)) continue
      found.add(next)
      visit(next)
    }
  }
  visit(start)
  return Array.from(found, file => relative(resolve(start, ".."), file)).sort()
}

it("each part of a replica loads only what it stands on", () => {
  const of = (name: string) => loads(join(views, `${name}.ts`))
  // What a page may know, who gets it and how it is shown stand alone.
  expect({ contract: of("contract"), interest: of("Interest"), presentation: of("presentation") }).toEqual({ contract: [], interest: [], presentation: [] })
  // How a view is made knows no packets, and how it is sent knows neither the game nor who gets what.
  expect(of("projection")).toEqual(["Interest.ts", "codecs.ts"])
  expect(of("publisher")).toEqual(["codecs.ts", "failure.ts", "wire.ts"])
  // A page that has a contract loads nothing that makes a view or that encodes one.
  for (const name of ["match", "peer"]) expect(of(name).filter(file => /projection|publisher|serving|Interest/.test(file)), name).toEqual([])
  expect(of("serving")).toEqual(expect.arrayContaining(["projection.ts", "publisher.ts"]))
})

it("a contract and what a page makes of it load none of the rules", () => {
  const fixtures = join(import.meta.dirname, "fixtures")
  expect(loads(join(fixtures, "cards/cards-sorted.ts"))).toEqual(["cards-contract.ts"])
  expect(loads(join(fixtures, "fog-lingering.ts"))).toEqual(["fog-contract.ts"])
  // The check finds the rules where they are.
  expect(loads(join(fixtures, "cards/cards-view.ts"))).toContain("cards.ts")
})

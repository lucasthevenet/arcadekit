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

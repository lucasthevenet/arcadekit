/** A page is built on the tree of nodes, and a room has only the tree. So a server loads nothing that draws, lays out or has a focus. */
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const dist = resolve(import.meta.dirname, "../dist")
/** Every module of this package that Node loads for one of them, in a process that has loaded nothing else. */
const loadedBy = (entry: string) => {
  const said = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { registerHooks } from "node:module"
    import { pathToFileURL } from "node:url"
    const loaded = []
    registerHooks({ load: (url, context, next) => { loaded.push(url); return next(url, context) } })
    await import(pathToFileURL(process.argv[1]))
    console.log(JSON.stringify(loaded))
  `, resolve(dist, entry)], { encoding: "utf8", timeout: 10_000 })
  return (JSON.parse(said) as string[]).filter(url => url.startsWith("file:"))
    .map(url => relative(dist, fileURLToPath(url)).replaceAll(sep, "/")).filter(file => !file.startsWith(".."))
}
const ofPage = (files: readonly string[]) => files.filter(file => file.startsWith("internal/page/"))

it("a room loads no module of the page", () => {
  // The check finds them where there are some.
  expect(ofPage(loadedBy("internal/page/page.js")).length).toBeGreaterThan(10)
  const room = loadedBy("server/Room.js")
  expect(room).toContain("internal/node/tree.js")
  expect(ofPage(room)).toEqual([])
})

it("the tree names nothing of the page, also where only a type is asked for", () => {
  const nodes = resolve(import.meta.dirname, "../src/internal/node"), files = readdirSync(nodes).filter(file => file.endsWith(".ts"))
  const named = (file: string) => [...readFileSync(resolve(nodes, file), "utf8").matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map(([, from]) => from!)
  expect(files.flatMap(named)).toContain("./tree.js")
  expect(files.flatMap(file => named(file).filter(from => /\/(?:page|browser|ui|audio)\//.test(from)).map(from => `${file} takes ${from}`))).toEqual([])
})

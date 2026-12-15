import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { parse, type DefaultTreeAdapterTypes } from "parse5"
import { guides } from "../src/catalog.ts"
import { games } from "../src/games.ts"
import modules from "../src/generated/modules.json" with { type: "json" }

const origin = "https://docs.invalid"
const files = new Set<string>()
const anchors = new Map<string, Set<string>>()
const headings = new Map<string, Map<string, string>>()
const links: [string, URL][] = []
const problems = new Set<string>()
const marked = new Set<string>()
const interactive = new Set<string>()

// Validate the rendered output, including Starlight's generated slugs and navigation.
function inspect(path: string, node: DefaultTreeAdapterTypes.Node) {
  if ("tagName" in node) {
    if (node.attrs.some(a => a.name === "data-interactive")) {
      if (node.tagName === "figure") interactive.add(path)
      if (node.tagName === "a") marked.add(node.attrs.find(a => a.name === "href")!.value)
    }
    if (node.tagName === "h3") {
      const id = node.attrs.find(a => a.name === "id")?.value
      for (const child of node.childNodes) {
        if (id && "value" in child) headings.get(path)!.set(id, child.value)
      }
    }
    for (const { name, value } of node.attrs) {
      if (name === "id") anchors.get(path)!.add(value)
      if (name === "href" || name === "src") {
        const url = new URL(value, origin + path)
        if (url.origin === origin) links.push([path, url])
      }
    }
  }
  if ("childNodes" in node) for (const child of node.childNodes) inspect(path, child)
}

for (const entry of readdirSync("dist", { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const file = join(entry.parentPath, entry.name)
  const path = file.replaceAll("\\", "/").slice("dist".length).replace(/\/index\.html$/, "/")
  files.add(path)
  if (statSync(file).size > 25 * 1024 * 1024) problems.add("Cloudflare asset exceeds 25 MiB " + path)
  if (!file.endsWith(".html") || path.startsWith("/play/")) continue
  headings.set(path, new Map())
  anchors.set(path, new Set())
  inspect(path, parse(readFileSync(file, "utf8")))
}

function requireFile(path: string) {
  if (!files.has(path)) problems.add("Missing file " + path)
}

requireFile("/pagefind/pagefind.js")
requireFile("/404.html")
for (const path of ["/start/", ...guides.map(id => `/guides/${id}/`)]) {
  requireFile(path)
  if (interactive.has(path) !== marked.has(path)) problems.add("Interactive guide and sidebar icon disagree on " + path)
}
for (const [id] of games) requireFile(`/play/${id}/`)
let total = 0
for (const { slug, symbols } of modules) {
  const page = "/" + slug + "/"
  requireFile(page)
  const actual = headings.get(page)
  for (const { name, id } of symbols) {
    if (actual?.get(id) !== name) problems.add(`Missing symbol ${name} on ${page}#${id}`)
  }
  total += symbols.length
}
for (const [from, { pathname, hash }] of links) {
  const path = decodeURIComponent(pathname)
  if (!files.has(path) || (hash && !anchors.get(path)?.has(decodeURIComponent(hash.slice(1))))) {
    problems.add(`${from} links to missing ${path}${hash}`)
  }
}
if (problems.size) throw new Error([...problems].join("\n"))
console.log(`Verified ${headings.size} pages, ${interactive.size} interactive guides, ${total} symbols, ${games.length} playable examples and ${links.length} local links.`)

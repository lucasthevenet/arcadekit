import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { parse, type DefaultTreeAdapterTypes } from "parse5"
import { areaFor, areas, domain, guides } from "../src/catalog.ts"
import { games } from "../src/games.ts"
import { packageModules, packages, packageSlug } from "../src/packages.ts"
import modules from "../src/generated/modules.json" with { type: "json" }

const origin = `https://${domain}`
const files = new Set<string>()
const canonicals = new Map<string, string>()
const homeMeta = new Map<string, string>()
const anchors = new Map<string, Set<string>>()
const headings = new Map<string, Map<string, string>>()
const links: [string, URL][] = []
const problems = new Set<string>()
const marked = new Set<string>()
const interactive = new Set<string>()
const currentPages = new Set<string>()
const sectionLinks = new Map<string, string[]>()
const referenceIndexes = new Map<string, Set<string>>([[areas.reference.href, new Set()]])
for (const pkg of packages) referenceIndexes.set(`/${packageSlug(pkg.name)}/`, new Set())

// Validate the rendered output, including Starlight's generated slugs and navigation.
function inspect(path: string, node: DefaultTreeAdapterTypes.Node, nav?: "sections" | "sidebar") {
  if ("tagName" in node) {
    const attr = (name: string) => node.attrs.find(a => a.name === name)?.value
    if (node.tagName === "link" && attr("rel") === "canonical") canonicals.set(path, attr("href") ?? "")
    if (path === "/" && node.tagName === "meta") {
      const key = attr("property") ?? attr("name")
      if (key?.startsWith("og:") || key?.startsWith("twitter:")) {
        if (homeMeta.has(key)) problems.add("Duplicate homepage tag " + key)
        homeMeta.set(key, attr("content") ?? "")
      }
    }
    if (node.tagName === "ul" && attr("aria-label") === "Documentation sections") nav = "sections"
    if (node.tagName === "sl-sidebar-state-persist") nav = "sidebar"
    if (node.tagName === "a") {
      const href = attr("href")!
      const area = areaFor(path)
      if (nav === "sidebar" && href !== areas.reference.href && href !== path) referenceIndexes.get(path)?.add(href)
      if (nav === "sections") {
        const entries = sectionLinks.get(path) ?? []
        entries.push(href)
        sectionLinks.set(path, entries)
        if ((attr("aria-current") === "location") !== (href === area?.href)) problems.add("Wrong active section on " + path)
      }
      if (nav === "sidebar" || attr("rel") === "next" || attr("rel") === "prev") {
        if (areaFor(href) !== area) problems.add(`Navigation crosses sections from ${path} to ${href}`)
        if (href === path && attr("aria-current") === "page") currentPages.add(path)
        if (attr("data-interactive") !== undefined) marked.add(href)
      }
    }
    if (node.tagName === "figure" && attr("data-interactive") !== undefined) interactive.add(path)
    if (node.tagName === "h3") {
      const id = attr("id")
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
  if ("childNodes" in node) for (const child of node.childNodes) inspect(path, child, nav)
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
requireFile("/sitemap-index.xml")
requireFile("/404.html")
// Social crawlers and installed apps fetch these assets outside the normal link graph.
if (homeMeta.get("og:type") !== "website") problems.add("Incorrect homepage Open Graph type")
for (const key of ["og:image", "twitter:image"]) {
  if (homeMeta.get(key) !== origin + "/og-image.png") problems.add("Incorrect homepage " + key)
}
requireFile("/og-image.png")
const manifest = JSON.parse(readFileSync("dist/site.webmanifest", "utf8"))
for (const icon of manifest.icons) requireFile(icon.src)
const roots = Object.values(areas).map(area => area.href)
for (const root of roots) requireFile(root)
for (const id of guides) requireFile(`/guides/${id}/`)
requireFile("/start/")
for (const path of headings.keys()) {
  if (path !== "/404.html" && canonicals.get(path) !== origin + path) problems.add("Incorrect canonical URL on " + path)
  if (!areaFor(path)) continue
  if (sectionLinks.get(path)?.join() !== roots.join()) problems.add("Incorrect documentation sections on " + path)
  if (!currentPages.has(path)) problems.add("Missing current page in sidebar on " + path)
  if (interactive.has(path) !== marked.has(path)) problems.add("Interactive example and sidebar icon disagree on " + path)
}
for (const { id } of games) requireFile(`/play/${id}/`)
for (const pkg of packages) {
  const index = `/${packageSlug(pkg.name)}/`
  requireFile(index)
  if (!referenceIndexes.get(areas.reference.href)?.has(index)) problems.add("Missing package link " + index)
  const expected = new Set(packageModules(pkg.name, modules).map(m => `/${m.slug}/`))
  const actual = referenceIndexes.get(index)!
  if (actual.size !== expected.size || [...expected].some(href => !actual.has(href))) {
    problems.add("Incorrect module links in sidebar on " + index)
  }
}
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
console.log(`Verified ${headings.size} pages, ${interactive.size} interactive pages, ${total} symbols and ${links.length} local links. Playable examples: ${games.map(game => game.id).join(", ")}.`)

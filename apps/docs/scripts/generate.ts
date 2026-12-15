import { existsSync, readFileSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import GithubSlugger from "github-slugger"
import { guides, repository } from "../src/catalog.ts"
import { reference } from "./reference.ts"

const root = resolve("../..")
const sourceRoot = repository + "/blob/" + (process.env.GITHUB_SHA || "remake/effect-core")
const output = "src/content/docs"
const files = new Map<string, string>()
function page(slug: string, title: string, body: string, description?: string) {
  const path = `${output}/${slug}.md`
  if (files.has(path)) throw new Error("Duplicate page " + slug)
  const frontmatter = ["---", "title: " + JSON.stringify(title)]
  if (description) frontmatter.push("description: " + JSON.stringify(description))
  files.set(path, [...frontmatter, "---", "", body.trim(), ""].join("\n"))
}

const examples: string[] = []
const modules = await reference(sourceRoot, code => examples.push(code))
if (!examples.length) throw new Error("No TypeScript examples found in the public JSDoc")
const topics = Map.groupBy(modules, mod => mod.topic)
for (const { name, slug, specifier, typeOnly, topic, description, content } of modules) {
  const related = guides.filter(([, , subjects]) => subjects.split(" ").includes(topic))
  const links = related.map(([id, title]) => `[${title}](/guides/${id}/)`).join(" · ")
  const statement = `import ${typeOnly ? "type " : ""}{ ${name} } from "${specifier}"`
  page(slug, name, [`[API reference](/api/) / ` + "`" + specifier + "`",
    description, "```ts\n" + statement + "\n```", content, links && "## Related guides\n\n" + links]
    .filter(Boolean).join("\n\n"), description || `${name} API from ${specifier}.`)
}

// Split only at documented section boundaries. All links still work in the
// repository README and resolve to the matching guide or source on the site.
const readme = readFileSync(join(root, "README.md"), "utf8")
const headings = [...readme.matchAll(/^## (.+)$|^### (Draw with PixiJS, Three\.js or vgpu)$/gm)]
const anchors = new Map<string, string>()
const bodies = new Map<string, string>()
for (const [id, title] of guides) {
  const index = headings.findIndex(h => (h[1] ?? h[2]) === title)
  if (index < 0) throw new Error("Missing README heading " + title)
  const heading = headings[index]
  const body = readme.slice(heading.index + heading[0].length, headings[index + 1]?.index).trim()
  bodies.set(id, body)
  anchors.set(title.toLowerCase().replaceAll(" ", "-"), "/guides/" + id + "/")
  for (const [, subheading] of body.matchAll(/^### (.+)$/gm)) {
    const anchor = subheading.toLowerCase().replaceAll(" ", "-")
    anchors.set(anchor, `/guides/${id}/#${anchor}`)
  }
}
function link(_match: string, href: string) {
  if (/^https?:/.test(href)) return _match
  if (href.startsWith("#")) {
    const local = anchors.get(href.slice(1))
    if (!local) throw new Error("Orphan README link " + href)
    return "](" + local + ")"
  }
  if (!existsSync(join(root, href))) throw new Error("Missing source " + href)
  return "](" + sourceRoot + "/" + href + ")"
}

for (const [id, title, subjects] of guides) {
  const body = bodies.get(id)!.replace(/\]\(([^)\s]+)\)/g, link).replace(/^### /gm, "## ")
  const links = subjects ? subjects.split(" ").map(topic => {
    const items = topics.get(topic)
    if (!items) throw new Error("Unknown entry point " + topic)
    return "`" + items[0].specifier + "` " + items.map(m => `[${m.name}](/${m.slug}/)`).join(" · ")
  }) : []
  page("guides/" + id, title, body + (links.length ? "\n\n## API reference\n\n" + links.join("\n\n") : ""))
}

// Categories and values can share a name, e.g. the Bindings type and the Bindings section.
// Reserve every heading in document order and verify the resulting fragments against the final HTML.
const catalog = modules.map(({ name, specifier, slug, symbols, content }) => {
  const slugger = new GithubSlugger()
  const anchors = new Map<string, string>()
  for (const [, level, title] of content.matchAll(/^(##|###) (.+)$/gm)) {
    const id = slugger.slug(title)
    if (level === "###") anchors.set(title, id)
  }
  return { name, specifier, slug, symbols: symbols.map(name => ({ name, id: anchors.get(name) })) }
})
files.set("src/generated/modules.json", JSON.stringify(catalog, null, 2))
for (const [index, example] of examples.entries()) {
  files.set(`src/generated/examples/${index}.ts`, example + "\nexport {}\n")
}
for (const [path, content] of files) {
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path) || readFileSync(path, "utf8") !== content) writeFileSync(path, content)
}
// Prune only generated files, including namespaces removed from an export map.
for (const dir of [output + "/api", output + "/guides", "src/generated/examples"]) {
  if (!existsSync(dir)) continue
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile() && !files.has(path)) unlinkSync(path)
  }
}
console.log(`Built ${guides.length} guides and ${modules.length} reference pages for ${topics.size} entry points. Extracted ${examples.length} JSDoc examples.`)

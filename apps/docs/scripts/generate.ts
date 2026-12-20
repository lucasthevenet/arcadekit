import { existsSync, readFileSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseFrontmatter } from "@astrojs/markdown-remark"
import GithubSlugger from "github-slugger"
import { guides, sourceRoot } from "../src/catalog.ts"
import { packages, packageSlug } from "../src/packages.ts"
import { reference } from "./reference.ts"

const output = "src/content/docs"
const files = new Map<string, string>()

function page(slug: string, title: string, body: string, description: string) {
  const path = `${output}/${slug}.md`
  if (files.has(path)) throw new Error("Duplicate page " + slug)
  const frontmatter = ["---", "title: " + JSON.stringify(title)]
  if (description) frontmatter.push("description: " + JSON.stringify(description))
  files.set(path, [...frontmatter, "---", "", body.trim(), ""].join("\n"))
}

const examples: string[] = []
const modules = await reference(sourceRoot, code => examples.push(code))
if (!examples.length) throw new Error("No TypeScript examples found in the public JSDoc")
const topics = new Set(modules.map(mod => mod.topic))
for (const { name, description } of packages) {
  files.set(`${output}/${packageSlug(name)}.mdx`, `---
title: ${JSON.stringify(name)}
description: ${JSON.stringify(description)}
tableOfContents: false
---

import Reference from "../../../components/Reference.astro"

<Reference name={${JSON.stringify(name)}} />
`)
}
// Backlinks use the title and topics from each guide's frontmatter.
const relatedGuides = guides.map(id => {
  const base = join(output, "guides", id)
  const file = existsSync(base + ".mdx") ? base + ".mdx" : base + ".md"
  const { frontmatter } = parseFrontmatter(readFileSync(file, "utf8"))
  const { title, topics: subjects = [] } = frontmatter
  if (!title || !Array.isArray(subjects)) throw new Error("Invalid guide metadata in " + file)
  for (const topic of subjects) {
    if (!topics.has(topic)) throw new Error(`Unknown entry point ${topic} in ${file}`)
  }
  return { id, title, subjects }
})
for (const { name, slug, specifier, typeOnly, topic, description, content } of modules) {
  const related = relatedGuides.filter(({ subjects }) => subjects.includes(topic))
  const links = related.map(({ id, title }) => `[${title}](/guides/${id}/)`).join(" · ")
  const statement = `import ${typeOnly ? "type " : ""}{ ${name} } from "${specifier}"`
  page(slug, name, [description, "```ts\n" + statement + "\n```", content, links && "## Related guides\n\n" + links]
    .filter(Boolean).join("\n\n"), description || `${name} API from ${specifier}.`)
}

// Categories and values can share a name, e.g. the Bindings type and the Bindings section.
// Reserve every heading in document order and verify the resulting fragments against the final HTML.
const catalog = modules.map(({ name, specifier, topic, slug, symbols, content }) => {
  const slugger = new GithubSlugger()
  const anchors = new Map<string, string>()
  for (const [, level, title] of content.matchAll(/^(##|###) (.+)$/gm)) {
    const id = slugger.slug(title)
    if (level === "###") anchors.set(title, id)
  }
  return { name, specifier, topic, slug, symbols: symbols.map(name => ({ name, id: anchors.get(name) })) }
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
for (const dir of [output + "/api", "src/generated/examples"]) {
  if (!existsSync(dir)) continue
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name).replaceAll("\\", "/")
    if (entry.isFile() && !files.has(path)) unlinkSync(path)
  }
}
console.log(`Built ${modules.length} reference pages for ${topics.size} entry points. Extracted ${examples.length} JSDoc examples.`)

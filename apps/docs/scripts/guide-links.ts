import { existsSync } from "node:fs"
import { relative, resolve, sep } from "node:path"
import type { RemarkPlugin } from "@astrojs/markdown-remark"
import { sourceRoot } from "../src/catalog.ts"
import modules from "../src/generated/modules.json" with { type: "json" }

const byTopic = Map.groupBy(modules, mod => mod.topic)

// Keep repository links usable on GitHub and pin them to the build commit on the site.
export const guideLinks: RemarkPlugin = () => (tree, file) => {
  const folder = resolve("src/content/docs/guides")
  if (!file.dirname || resolve(file.dirname) !== folder) return
  function linkSources(node: typeof tree | (typeof tree.children)[number]) {
    if (node.type === "link" && node.url.startsWith("../")) {
      const path = resolve(folder, node.url)
      const source = relative(resolve("../.."), path).split(sep).join("/")
      if (source.startsWith("../") || !existsSync(path)) throw new Error("Missing source " + source)
      node.url = sourceRoot + "/" + source
    }
    if ("children" in node) node.children.forEach(linkSources)
  }
  linkSources(tree)

  const topics = file.data.astro?.frontmatter?.topics
  if (!Array.isArray(topics) || !topics.length) return
  tree.children.push({ type: "heading", depth: 2, children: [{ type: "text", value: "API reference" }] })
  for (const topic of topics) {
    const items = byTopic.get(topic)
    if (!items) throw new Error("Unknown entry point " + topic)
    const paragraph: Extract<typeof tree.children[number], { type: "paragraph" }> = {
      type: "paragraph", children: [{ type: "inlineCode", value: items[0].specifier }]
    }
    tree.children.push(paragraph)
    items.forEach(({ name, slug }, index) => {
      paragraph.children.push({ type: "text", value: index ? " · " : " " })
      paragraph.children.push({ type: "link", url: "/" + slug + "/", children: [{ type: "text", value: name }] })
    })
  }
}

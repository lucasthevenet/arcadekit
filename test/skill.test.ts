import { strict as assert } from "node:assert"
import { execSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { posix } from "node:path"
import { it } from "@effect/vitest"

const root = new URL("../packages/arcadekit/", import.meta.url)
const directory = "skills/arcadekit"
const skill = `${directory}/SKILL.md`
const references = readdirSync(new URL(`${directory}/references/`, root))
  .filter(name => name.endsWith(".md"))
  .map(name => `${directory}/references/${name}`)
const read = (path: string) => readFileSync(new URL(path, root), "utf8")

it("packs the skill, its entry points and the files they link to", () => {
  // The unit suite already built core. Avoid rebuilding it in parallel with tests.
  const output = execSync("pnpm --config.ignore-scripts=true pack --dry-run --json", {
    cwd: root, encoding: "utf8"
  })
  const { files }: { files: { path: string }[] } = JSON.parse(output)
  const packed = new Set(files.map(file => file.path))
  assert.deepEqual([...packed].filter(path => path.startsWith(`${directory}/`)).sort(), [skill, ...references].sort())
  const pointers = ["README.md", "AGENTS.md", "CLAUDE.md"]
  for (const path of pointers) {
    assert.ok(read(path).includes(`(./${skill})`), `Missing skill link in ${path}`)
  }
  const index = read(skill)
  const metadata = index.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ""
  assert.match(metadata, /^name: arcadekit$/m)
  assert.match(metadata, /^description: \S/m)
  for (const path of references) {
    const link = posix.relative(directory, path)
    assert.ok(index.includes(`(./${link})`), `Missing reference in ${skill}: ${link}`)
  }
  for (const path of [...pointers, skill, ...references]) {
    assert.ok(packed.has(path), `Missing ${path} from core`)
    for (const [, link] of read(path).matchAll(/\]\((\.{1,2}\/[^)]+)\)/g)) {
      const target = posix.join(posix.dirname(path), link!)
      assert.ok(packed.has(target), `${path} links to unpackaged ${target}`)
    }
  }
})

it("the skill points to public entry points and existing guides", () => {
  const text = [skill, ...references].map(read).join("\n")
  for (const [, name] of text.matchAll(/`((?:arcadekit|@arcadekit\/[\w-]+)\/[\w/-]+)`/g)) {
    assert.ok(existsSync(new URL(import.meta.resolve(name!))), `Missing entry point ${name}`)
  }
  const guides = new URL("../apps/docs/src/content/docs/guides/", import.meta.url)
  for (const [, slug] of text.matchAll(/https:\/\/arcadekit\.dev\/guides\/([\w-]+)\//g)) {
    assert.ok(["md", "mdx"].some(ext => existsSync(new URL(`${slug}.${ext}`, guides))), `Missing guide ${slug}`)
  }
})

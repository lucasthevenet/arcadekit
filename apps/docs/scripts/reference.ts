import { readFileSync } from "node:fs"
import { basename, join, relative, resolve } from "node:path"
import { format } from "prettier"
import { Application, DeclarationReflection, ReferenceReflection, ReflectionKind, type Comment, type CommentDisplayPart } from "typedoc"
import ts from "typescript"
import { packages as manifests } from "../src/packages.ts"

const packages = resolve("../../packages")

// The package export maps decide which files are public. A dependency reached
// by two entry points still has a distinct import path on each page.
function entryPoints() {
  const entries = new Map<string, { specifier: string; topic: string }>()
  for (const pkg of manifests) {
    const dir = join(packages, basename(pkg.name))
    for (const [key, target] of Object.entries(pkg.exports)) {
      const specifier = pkg.name + key.slice(1)
      // Keep scoped subpaths under their package, e.g. rapier/2d.
      const topic = pkg.name === "arcadekit"
        ? (key === "." ? "core" : key.slice(2))
        : basename(pkg.name) + key.slice(1)
      const file = resolve(dir, target.types.replace("./dist/", "./src/").replace(/\.d\.ts$/, ".ts"))
      // TypeDoc reads entry points as globs and returns slash-separated source paths on Windows.
      entries.set(file.replaceAll("\\", "/"), { specifier, topic })
    }
  }
  return entries
}

const printer = ts.createPrinter({ removeComments: true })
const declarations = new Map<string, Map<string, string[]>>()

// Read the declarations shipped to users. This preserves overloads, inferred
// return types, and mapped types without showing implementation bodies.
function signature(filename: string, name: string) {
  let file = declarations.get(filename)
  if (!file) {
    const path = filename.replace("/src/", "/dist/").replace(/\.ts$/, ".d.ts")
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest)
    let original: ts.SourceFile | undefined
    file = new Map()
    for (const node of source.statements) {
      const identifiers = ts.isVariableStatement(node)
        ? node.declarationList.declarations.map(d => d.name)
        : ts.isDeclarationStatement(node) ? [node.name] : []
      for (const id of identifiers) {
        if (!id || !ts.isIdentifier(id)) continue
        // Destructured exports can share one declaration.
        const declaration = ts.isVariableStatement(node)
          ? ts.factory.updateVariableStatement(node, node.modifiers, ts.factory.updateVariableDeclarationList(
            node.declarationList, node.declarationList.declarations.filter(d => d.name === id)
          ))
          : node
        let printed = printer.printNode(ts.EmitHint.Unspecified, declaration, source).replace(/^export /, "")
        // tsc hides the constructor of a tagged error or Context.Service behind a private alias.
        if (ts.isClassDeclaration(node) && printed.includes("extends " + id.text + "_base")) {
          original ??= ts.createSourceFile(filename, readFileSync(filename, "utf8"), ts.ScriptTarget.Latest)
          const cls = original.statements.find((s): s is ts.ClassDeclaration =>
            ts.isClassDeclaration(s) && s.name?.text === id.text)
          const base = cls?.heritageClauses?.[0]?.types[0]?.expression.getText(original)
          if (!base) throw new Error("Missing base class for " + id.text)
          printed = printed.replace(id.text + "_base", () => base)
        }
        const group = file.get(id.text) ?? []
        group.push(printed)
        file.set(id.text, group)
      }
    }
    declarations.set(filename, file)
  }
  const code = file.get(name)
  if (!code) throw new Error(`Missing declaration for ${name} in ${filename}`)
  return code.join("\n")
}

const resolveExport = (item: DeclarationReflection) => {
  const target = item instanceof ReferenceReflection ? item.getTargetReflectionDeep() : item
  if (!(target instanceof DeclarationReflection)) throw new Error(`Cannot resolve ${item.name}`)
  return target
}

function markdown(parts: CommentDisplayPart[] = []) {
  return parts.map(p => p.kind === "inline-tag" ? "`" + p.text + "`" : p.text).join("").trim()
}

function documentation(comment: Comment | undefined) {
  const notes = [markdown(comment?.summary)]
  for (const tag of comment?.blockTags ?? []) {
    if (["@category", "@since", "@example", "@group"].includes(tag.tag)) continue
    const label = tag.name ?? tag.tag.slice(1)
    notes.push(`**${label[0].toUpperCase() + label.slice(1)}** ${markdown(tag.content)}`)
  }
  return notes.filter(Boolean).join("\n\n")
}

export interface Module {
  name: string
  topic: string
  specifier: string
  slug: string
  symbols: string[]
  typeOnly: boolean
  description: string
  content: string
}

export async function reference(sourceRoot: string, example: (source: string) => void) {
  const entries = entryPoints()
  const app = await Application.bootstrap({
    entryPoints: [...entries.keys()], tsconfig: "tsconfig.api.json", basePath: packages,
    alwaysCreateEntryPointModule: true, excludePrivate: true, excludeInternal: true,
    disableGit: true, sourceLinkTemplate: sourceRoot + "/packages/{path}#L{line}",
    readme: "none", categorizeByGroup: false, skipErrorChecking: true
  })
  const project = await app.convert()
  if (!project || app.logger.hasErrors() || project.children?.length !== entries.size) {
    throw new Error("TypeDoc could not read every public entry point")
  }
  const modules: Module[] = []
  for (const entry of project.children) {
    const info = entries.get(entry.sources![0].fullFileName)!
    for (const item of entry.children ?? []) {
      const namespace = resolveExport(item)
      const typeOnly = namespace.kindOf(ReflectionKind.TypeAlias | ReflectionKind.Interface)
      const members = namespace.kind === ReflectionKind.Namespace ? namespace.children! : [item]
      const groups = new Map<string, string[]>()
      const { name } = item
      for (const member of members) {
        const target = resolveExport(member)
        const { fullFileName, line } = target.sources![0]
        const source = relative(packages, fullFileName).replaceAll("\\", "/")
        const url = `${sourceRoot}/packages/${source}#L${line}`
        const comment = target.comment ?? target.signatures?.find(s => s.comment)?.comment
        const since = markdown(comment?.getTag("@since")?.content)
        const category = namespace.categories?.find(g => g.children.includes(member))?.title
        const kind = target.kind === ReflectionKind.TypeAlias ? "Type alias" : ReflectionKind[target.kind]
        const group = category && category !== "Other" ? category :
          target.kindOf(ReflectionKind.TypeAlias | ReflectionKind.Interface) ? "Types" :
          target.kindOf(ReflectionKind.Function) ? "Functions" :
          target.kindOf(ReflectionKind.Class) ? "Classes" : "Values"

        const raw = signature(fullFileName, target.name)
        const code = (await format(raw, { parser: "typescript", semi: false, printWidth: 76 })).trim()
        const block = "```ts\n" + code + "\n```"
        const paragraphs = [
          "### " + member.name,
          `<small class="api-meta">${kind}${since ? " · Since " + since : ""} · <a href="${url}">Source ↗</a></small>`,
          documentation(comment),
          code.split("\n").length > 24 ? "<details>\n<summary>Full signature</summary>\n\n" + block + "\n\n</details>" : block
        ]
        for (const parameter of target.signatures?.[0]?.parameters ?? []) {
          if (parameter.comment) paragraphs.push("**`" + parameter.name + "`** " + documentation(parameter.comment))
        }
        for (const property of target.children ?? []) {
          if (!property.sources?.some(s => s.fullFileName.startsWith(packages + "/"))) continue
          const note = documentation(property.comment ?? property.signatures?.[0]?.comment)
          if (note) paragraphs.push("**`" + property.name + "`** " + note)
        }
        for (const tag of comment?.getTags("@example") ?? []) {
          const text = markdown(tag.content)
          paragraphs.push("**Example**\n\n" + text)
          for (const match of text.matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)) example(match[1])
        }
        const section = groups.get(group) ?? []
        section.push(paragraphs.filter(Boolean).join("\n\n"))
        groups.set(group, section)
      }
      const slug = `api/${info.topic}/${name}`.toLowerCase()
      modules.push({ ...info, name, slug, typeOnly, symbols: members.map(m => m.name),
        description: namespace.kind === ReflectionKind.Namespace ? documentation(item.comment ?? namespace.comment) : "",
        content: [...groups].sort(([a], [b]) => priority(a) - priority(b))
          .map(([heading, sections]) => ["## " + heading, ...sections].join("\n\n")).join("\n\n")
      })
    }
  }
  return modules
}

function priority(name: string) {
  if (name === "Constructors") return 0
  if (name === "Classes") return 2
  if (name === "Types") return 3
  return 1
}

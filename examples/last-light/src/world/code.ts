import { Gpu } from "@arcadekit/gpu"

/** What the words of a shader file stand for, as in `{ frame: world.frame }` for `frame.sun`. */
export type Scope = Readonly<Record<string, unknown>>

const isHole = (value: unknown): value is Gpu.Hole => typeof value === "object" && value !== null && ("emit" in value || "strings" in value)

/**
 * The text of a shader file as a piece that `Gpu.wgsl` could have made. Every path that `scope` knows, such as
 * `frame.sun` or `paints.surface`, becomes a hole. What follows it, such as `.xyz`, stays as it is.
 */
export function code(text: string, scope: Scope, uses: readonly Gpu.Wgsl[] = []): Gpu.Wgsl {
  const parts: string[] = []
  const holes: Gpu.Hole[] = []
  let from = 0
  const bare = text.replace(/\/\/.*$/gm, "")
  for (const { 0: path, index } of bare.matchAll(/(?<![\w.])[a-z]\w*(?:\.\w+)*/g)) {
    const words = path.split(".")
    if (!Object.hasOwn(scope, words[0]!)) continue
    let value: unknown = scope
    let used = 0
    while (used < words.length && typeof value === "object" && value !== null && words[used]! in value) {
      value = (value as Scope)[words[used++]!]
    }
    if (!isHole(value)) throw new TypeError(`A shader reads ${path}, which nobody gives it`)
    parts.push(bare.slice(from, index))
    holes.push(value)
    from = index + words.slice(0, used).join(".").length
  }
  parts.push(bare.slice(from))
  // To name another piece in a comment is enough to bring it along.
  for (const use of uses) {
    parts[parts.length - 1] += "\n// "
    holes.push(use)
    parts.push("\n")
  }
  return Gpu.wgsl(Object.assign(parts, { raw: parts }), ...holes)
}

/**
 * Functions, structs and constants that other pieces use by their names. A shader has them once, however many ask for
 * them: write `// ${library}` on a line of its own.
 */
export const library = (text: string, scope: Scope = {}, ...uses: readonly Gpu.Wgsl[]) => code(`fn part() {}\n${text}`, scope, uses)

/** Numbers and colours for the head of a shader, by their names in it. */
export const constants = (values: Readonly<Record<string, number | readonly number[]>>) =>
  Object.entries(values)
    .map(([name, n]) => `const ${name} = ${typeof n === "number" ? `f32(${n})` : `vec${n.length}f(${n.join(", ")})`};\n`)
    .join("")

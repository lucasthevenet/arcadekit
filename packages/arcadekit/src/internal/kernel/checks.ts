/**
 * Holding a model to its schema on every commit, at the price of what changed in it.
 *
 * A tick changes a few fields of a model that already passed. That one is frozen, so whatever the new model shares with
 * it still fits, and only the rest is decoded. This can only find that a value fits. In any other case the decoder of
 * the whole schema has the last word, so what is refused, and with which words, does not depend on the shortcut.
 */
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"

type Codec = Schema.ConstraintCodec<unknown, unknown>

/** Whether a value certainly fits, next to one in the same place that does. */
type Fits = (value: unknown, last: unknown) => boolean

const strict = { onExcessProperty: "error" } as const

/** A place where `last` holds nothing. No schema takes it for the same value. */
const nothing = Symbol()

/** Decode a value on its own, for what has no parts to compare. */
function whole(ast: SchemaAST.AST): Fits {
  const decode = Schema.decodeUnknownSync(Schema.make<Codec>(ast), strict)
  return value => {
    try {
      decode(value)
      return true
    } catch {
      return false
    }
  }
}

function struct({ propertySignatures }: SchemaAST.Objects): Fits {
  const fields = new Map(propertySignatures.map(({ name, type }) =>
    [String(name), { fits: fitsOf(type), optional: SchemaAST.isOptional(type) }]))
  return (value, last) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false
    if (Object.getOwnPropertySymbols(value).length > 0) return false
    const now = value as Readonly<Record<string, unknown>>, before = last as typeof now
    const names = Object.keys(now)
    for (const name of names) {
      const field = fields.get(name)
      if (!field?.fits(now[name], Object.hasOwn(before, name) ? before[name] : nothing)) return false
    }
    if (names.length === fields.size) return true
    // A field can also be inherited or not enumerable. The decoder reads such a one, so it is not taken for absent.
    for (const [name, { optional }] of fields) if (!names.includes(name) && (!optional || name in now)) return false
    return true
  }
}

function tuple({ elements }: SchemaAST.Arrays): Fits {
  const fits = elements.map(element => fitsOf(element))
  return (value, last) => Array.isArray(value) && value.length === fits.length &&
    fits.every((one, i) => one(value[i], (last as readonly unknown[])[i]))
}

function list(fits: Fits): Fits {
  return (value, last) => {
    if (!Array.isArray(value)) return false
    const before = last as readonly unknown[]
    for (let i = 0; i < value.length; i++) if (!fits(value[i], i < before.length ? before[i] : nothing)) return false
    return true
  }
}

/** A rule of the schema on a whole value can depend on every part of it, so such a value has no parts here. */
function partsOf(ast: SchemaAST.AST): Fits | undefined {
  if (ast.checks || ast.encoding) return undefined
  if (SchemaAST.isObjects(ast)) {
    const named = ast.propertySignatures.length > 0 && ast.propertySignatures.every(({ name }) => typeof name === "string")
    return named && ast.indexSignatures.length === 0 && !ast.encodingChecks ? struct(ast) : undefined
  }
  if (!SchemaAST.isArrays(ast) || ast.encodingChecks) return undefined
  const [item, ...tail] = ast.rest
  if (item === undefined) return ast.elements.some(SchemaAST.isOptional) ? undefined : tuple(ast)
  if (ast.elements.length > 0 || tail.length > 0) return undefined
  // The decoder is faster at a long list of numbers than a look at each of them.
  const parts = partsOf(item)
  return parts && list(fitsOf(item, parts))
}

function fitsOf(ast: SchemaAST.AST, parts = partsOf(ast)): Fits {
  const alone = whole(ast)
  return (value, last) => Object.is(value, last) || (parts && last !== nothing ? parts(value, last) : alone(value, last))
}

/** Throw when a value does not fit the schema. `last` is a frozen value that does, when there is one. */
export function checkOf(schema: Codec) {
  const type = Schema.toType(schema)
  const decode = Schema.decodeUnknownSync(type, strict), fits = fitsOf(type.ast)
  return (value: unknown, last?: unknown): void => {
    if (last === undefined || !fits(value, last)) decode(value)
  }
}

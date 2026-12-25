import type * as Component from "../Component.js"

/** A function that stands for a part, and gives the part with values to start from when it is called. */
export function callable<A extends Component.Struct | Component.Value>(part: A): A {
  const start = (values: unknown): Component.Preset => {
    if (part.kind === "Struct") {
      for (const name of Object.keys(values as object)) {
        if (!Object.hasOwn(part.fields, name)) throw new TypeError(`${part.name} has no field ${name}`)
      }
    }
    return Object.freeze({ kind: "Preset", component: start as unknown as Component.Any, values: Object.freeze(values) })
  }
  const { name, ...rest } = part
  Object.defineProperty(start, "name", { value: name, enumerable: true })
  return Object.assign(start, rest) as unknown as A
}

/** What holds the fields of a component or the state of a behavior. Without any it is a mark. */
export function stored(name: string, fields: Component.Fields): Component.Struct | Component.Tag {
  return Object.keys(fields).length === 0
    ? { kind: "Tag", name } : callable({ kind: "Struct", name, fields: Object.freeze({ ...fields }) })
}

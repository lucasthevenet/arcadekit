/**
 * What a rule reads and writes through: an object with a getter and a setter per field, over the columns of one tick.
 *
 * The accessors stand on a prototype. V8 keeps an ordinary object with accessors of its own as a dictionary, and a rule
 * over many entities then spends most of its time in lookups. An object is made once per rule and pointed at the tables
 * of each tick, so a tick allocates nothing per entity and next to nothing per rule.
 */
import type * as Component from "../Component.js"
import type { Column } from "../Field.js"
import type * as Relation from "../Relation.js"
import { keyOf } from "./names.js"
import { cell, type Cells, numeric, pointed, type Store, type Table } from "./storage.js"

/** The slot a rule is at. It is -1 while no callback runs, so nothing kept from one can read or write. */
export interface Place {
  index: number
}

export type Aim = (table: Table) => void

function expired(): never {
  throw new Error("This entity was only valid inside the callback. Keep its id, or what you read")
}

const readOnly = (name: string) => () => {
  throw new TypeError(`Cannot set ${name}, which this rule only reads. List the component in write or change`)
}

export const define = (target: object, name: string, accessor: PropertyDescriptor) =>
  Object.defineProperty(target, name, { enumerable: true, configurable: false, ...accessor })

/** An empty object that has everything of its prototype. */
export const seal = (prototype: object): object => Object.freeze(Object.create(prototype))

/** The fields of a struct at one place. */
export function fields(component: Component.Struct, place: Place, writable: boolean): { readonly view: object; readonly aim: Aim } {
  const prototype = {}
  const aims: Aim[] = []
  for (const [name, field] of Object.entries(component.fields)) {
    const full = `${component.name}.${name}`
    if (field.kind === "bool" || field.kind === "value") {
      const flag = field.kind === "bool"
      let cells: Cells = []
      aims.push(table => { cells = table.columns[name]! })
      define(prototype, name, {
        get() {
          const { index } = place
          if (index < 0) expired()
          return flag ? cells[index] === 1 : cells[index]
        },
        set: writable ? value => {
          const { index } = place
          if (index < 0) expired()
          cells[index] = cell(field, value) as never
        } : readOnly(full)
      })
      continue
    }
    const { kind } = field
    let column: Column = new Float64Array()
    let due: Set<number> | undefined
    aims.push(table => {
      column = table.columns[name] as Column
      due = table.due?.get(name)
    })
    define(prototype, name, {
      get() {
        const { index } = place
        if (index < 0) expired()
        return column[index]
      },
      set: writable ? value => {
        const { index } = place
        if (index < 0) expired()
        column[index] = numeric(kind, value)
        due?.delete(index)
      } : readOnly(full)
    })
  }
  return { view: seal(prototype), aim: table => { for (const aim of aims) aim(table) } }
}

/**
 * One component under a name of `target`: an object of fields, a value, or `true`. A part that an entity may lack is
 * `undefined` where it does.
 */
export function part(
  target: object, component: Component.Any, place: Place, writable: boolean, { name = keyOf(component.name), optional = false } = {}
): Aim {
  let present: Uint8Array | undefined
  const here = () => {
    if (place.index < 0) expired()
    return present === undefined || present[place.index] === 1
  }
  const aimed = (aim: Aim): Aim => optional ? table => {
    present = table.present
    aim(table)
  } : aim
  switch (component.kind) {
    case "Struct": {
      const { view, aim } = fields(component, place, writable)
      define(target, name, optional ? { get: () => here() ? view : undefined } : { value: view })
      return aimed(aim)
    }
    case "Value": {
      let { values } = { values: new Map<number, unknown>() }
      define(target, name, {
        get() {
          if (place.index < 0) expired()
          return values.get(place.index)
        },
        set: writable ? value => {
          if (place.index < 0) expired()
          values.set(place.index, cell({ kind: "value", initial: undefined, schema: component.schema }, value))
        } : readOnly(component.name)
      })
      return table => { values = table.values }
    }
    case "Tag":
      define(target, name, optional ? { get: () => here() ? true : undefined } : { value: true })
      return aimed(() => {})
  }
}

/** Whom the entity at a place points at. */
export function pointer(target: object, relation: Relation.Any, place: Place, store: () => Store) {
  define(target, keyOf(relation.name), {
    get() {
      if (place.index < 0) expired()
      const now = store()
      return pointed(now, now.roster.ids[place.index]!, relation)
    }
  })
}

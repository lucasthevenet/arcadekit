/** How the library reads what a player did. `Input` exports the declarations and leaves these out. */
import type * as Schema from "effect/Schema"
import type { Action, Button, Chosen, Group, Pressable } from "../input/actions.js"
import type { Entry, Frame, Press } from "../input/frame.js"

export const isPress = (entry: Entry | undefined): entry is Press => typeof entry === "object" && "held" in entry
export const isChosen = (entry: Entry | undefined): entry is readonly Schema.Json[] => Array.isArray(entry)

/** An entry as a number: where an axis stands, or 1 for a button that was down for any part of the tick. */
export const level = (entry: Entry | undefined): number =>
  typeof entry === "number" ? entry : isPress(entry) ? Number(entry.held || entry.pressed) : 0

/** What a frame says, as text. A neutral entry says the same as none, so it is left out. */
export const said = ({ actions, groups, messages }: Frame): string =>
  JSON.stringify([
    Object.entries(actions).filter(([, entry]) => isChosen(entry) ? entry.length > 0 : level(entry) !== 0), groups, messages
  ])

/** Read what a view, a handler or a test pressed. Anything that is not input, such as a message, gives nothing. */
export function pressable(value: unknown): Pressable | undefined {
  if (typeof value === "function" && "id" in value && "control" in value) {
    throw new TypeError(`Call ${String(value.id)} with its data: it is a choice`)
  }
  if (typeof value !== "object" || value === null || !("id" in value) || typeof value.id !== "string") return undefined
  if ("data" in value) return value as Chosen
  const { control } = value as Partial<Action>
  if (control?._tag === "Axis") throw new TypeError(`${value.id} is an axis. Only a button or a choice can be pressed`)
  return control?._tag === "Button" ? value as Action<string, Button> : undefined
}

const isAction = (entry: Action | Group): entry is Action =>
  typeof (entry as Action).id === "string" && typeof (entry as Action).control === "object"

/** The actions a host samples, flattened out of their groups, in declaration order. No device makes a choice. */
export const sampled = (actions: readonly (Action | Group)[] = []): readonly Action[] =>
  actions.flatMap(entry => isAction(entry) ? [entry] : Object.values(entry)).filter(({ control }) => control._tag !== "Choice")

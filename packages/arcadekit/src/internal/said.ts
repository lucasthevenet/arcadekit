/** The messages that players send, as a frame carries them. */
import * as Schema from "effect/Schema"
import type { Act } from "../input/frame.js"
import type { Any, FromPlayer, Sent } from "../Message.js"
import { freeze } from "./data.js"
import { mentions, refuse } from "./geometry.js"
import { jsonOf } from "./json.js"
import { declaration, type Declaration, type Fields } from "./protocol.js"

/** Under this name an instance has its entry in a frame, and its class the way to read one. */
export const said = "~arcadekit/Message/Player"

/** What a frame holds of a message, under its tag: the fields without the tag. */
export interface Said {
  readonly id: string
  readonly data: Schema.Json
}

interface Speaking {
  readonly [said]: (data: unknown) => unknown
}

/** Declare a message whose instances know what a frame carries of them. */
export function speaking<Tag extends string, F extends Fields>(tag: Tag, fields: F): Declaration<Tag, F, Sent> {
  const made = declaration<Tag, F, Sent>(tag, fields)
  const codec = Schema.toCodecJson(Schema.Struct(fields)) as unknown as Schema.Codec<object, Schema.Json>
  const encode = Schema.encodeUnknownSync(codec)
  Object.defineProperty(made.prototype, said, {
    get(this: object): Said {
      const data = encode(this)
      refuse(tag, data)
      return Object.freeze({ id: tag, data: freeze(data) })
    }
  })
  return Object.assign(made, {
    // The class that a game declares extends this one, so what it hears is an instance of that class.
    [said](this: new (data: object, options: Schema.MakeOptions) => object, data: unknown) {
      return freeze(new this(jsonOf(codec).decode(data) as object, { disableChecks: true }))
    }
  })
}

/**
 * Reads what a frame holds of a message. Data that does not fit its fields throws, and so does what the page of a player
 * never sends: something that would be taken for a mesh in the state of the game, or a text that can become that.
 */
export function readSaid(message: FromPlayer, data: unknown): unknown {
  if (mentions(data)) throw new TypeError(`${message.tag} names geometry`)
  const read = (message as unknown as Speaking)[said](data)
  refuse(message.tag, read)
  return read
}

export const isFromPlayer = (value: unknown): value is FromPlayer =>
  typeof value === "function" && (value as Partial<Any>).source === "player"

/** What a view, a node or a test gives a player to do. Anything else is refused by what it is. */
export function acting(value: unknown): Act {
  if (typeof value === "object" && value !== null) {
    if (said in value) return value as Sent
    const { id, control } = value as { readonly id?: unknown; readonly control?: { readonly _tag?: unknown } }
    if (control?._tag === "Button") return value as Act
    if (control?._tag === "Axis") throw new TypeError(`${String(id)} is an axis, and only a button can be pressed`)
    if (control?._tag === "Vector") throw new TypeError(`${String(id)} is a vector, and only a button can be pressed`)
    if ("_tag" in value) throw new TypeError(`${String(value._tag)} is no message of a player. Declare it with Message.player, and make it with new`)
  }
  if (isFromPlayer(value)) throw new TypeError(`Make a ${value.tag} with its data: new ${value.tag.split(".").at(-1)!}({ … })`)
  throw new TypeError("Expected a button or a message of a player")
}

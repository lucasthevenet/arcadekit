import type { Declaration, Declared, Fields } from "./internal.ts"

/** A request to change one scene. */
export interface Any extends Declared<"Message"> {
  readonly source?: "player"
}

/** Sent by the scene itself, or by scenes when the contract lists it under `receives`. */
export declare const make: <const Tag extends string, const F extends Fields = {}>(tag: Tag, fields?: F) =>
  Declaration<"Message", Tag, F>

/** Also sent by a person, through a view or a local scene. The handler reads the player from `$.from`. */
export declare const player: <const Tag extends string, const F extends Fields = {}>(tag: Tag, fields?: F) =>
  Declaration<"Message", Tag, F> & { readonly source: "player" }

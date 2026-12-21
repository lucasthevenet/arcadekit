import type { Schema } from "effect"
import type { Declaration, Named } from "./Protocol.ts"

export type Any = Named<"Message">

/** An intent. Any scene that has the contract in scope may send it. Do not export the class to keep it private. */
export declare function make<const T extends string, const F extends Schema.Struct.Fields = {}>(
  tag: T, fields?: F
): Declaration<"Message", T, F>

/**
 * An intent a player may submit from outside the simulation. It travels in that player's frame, so it is
 * recorded, replicated and replayed. It is the only kind a view or a local scene can send to a simulation scene.
 */
export declare function player<const T extends string, const F extends Schema.Struct.Fields = {}>(
  tag: T, fields?: F
): Declaration<"Message", T, F> & { readonly source: "player" }

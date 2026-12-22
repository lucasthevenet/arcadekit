import type { Schema } from "effect"
import type { Declaration, Named } from "./Protocol.ts"

export type Any = Named<"Event">

/** A fact a scene emits. Every scene that lists the contract in `uses` may handle it in `on`. */
export declare function make<const T extends string, const F extends Schema.Struct.Fields = {}>(
  tag: T, fields?: F
): Declaration<"Event", T, F>

import type { Declaration, Declared, Fields } from "./internal.ts"

/** A fact a scene announces. Every scene that uses the emitter can react to it. */
export type Any = Declared<"Event">

export declare const make: <const Tag extends string, const F extends Fields = {}>(tag: Tag, fields?: F) =>
  Declaration<"Event", Tag, F>

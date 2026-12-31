import { sessionProtocol } from "../hosting.ts"

const { version } = sessionProtocol({ game: "any" })

/** What a machine may say of itself in place of the truth. */
export type Said = { readonly [K in "room" | "game" | "rules" | "props" | "pass" | "seats" | "holds" | "version"]?: unknown }

/** The first packet of a machine that wants to play this game in this room, as the library writes it. */
export const greeting = (game: { readonly name: string }, room: string, said: Said = {}) => JSON.stringify({
  _tag: "Greet", version, room, game: game.name, rules: 1, props: {}, pass: null, seats: [0], ...said
})

/**
 * The tools without a panel, for a program that has no document, such as a server that runs rooms. An agent reads its
 * games through a `DevToolsServer`, beside those of the pages that joined them.
 */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { Inspect } from "arcadekit/inspect"
import { defaultPort, urlOf } from "./agent/wire.js"
import { attach as attachLayer, claimed } from "./attached.js"
import { type AgentOptions, hub } from "./hub.js"

export interface Options extends AgentOptions {
  /** How many ticks to keep of each game. Defaults to 300. A server with many rooms needs fewer. */
  readonly maxTicks?: number
}

/**
 * Follow every room and page that runs under this layer, and tell the server of them. Without a page that says where the
 * server is, it looks for one at `http://127.0.0.1:4784`. The games run on when there is none, and the link is made as
 * soon as one starts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Room } from "arcadekit/server"
 * import { DevToolsHeadless } from "@arcadekit/devtools"
 *
 * class Arena extends Node.Service<Arena>()("Arena", { make: () => Node.process(Effect.void) }) {}
 *
 * export const serve = Effect.gen(function*() {
 *   const room = yield* Room.open(Node.simulation(Arena), { name: "lobby" })
 *   return yield* Room.pace(room)
 * }).pipe(Effect.scoped, Effect.provide(DevToolsHeadless.layer({ maxTicks: 120 })))
 * ```
 *
 * @category DevTools
 * @since 1.0.0-alpha.3
 */
export const layer = (options: Options = {}): Layer.Layer<never> => Layer.effect(Inspect.Sources, Effect.gen(function*() {
  yield* claimed
  const doc = globalThis.document as Document | undefined
  const { games, reach } = hub(doc ? options : { server: urlOf(defaultPort), ...options }, { came() {}, left() {} }, doc)
  yield* Effect.addFinalizer(() => Effect.sync(games.stop))
  yield* reach
  return games.sources
}))

/**
 * Follow every game of the program that is given no tools of its own, like `DevTools.attach` without the panel.
 *
 * @category DevTools
 * @since 1.0.0-alpha.3
 */
export const attach = (options?: Options): void => attachLayer(layer(options))

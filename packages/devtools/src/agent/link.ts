/** The link from a program that runs games to the server. It is made again whenever it breaks, so either can start first. */
import * as Effect from "effect/Effect"
import * as Schedule from "effect/Schedule"
import type * as Scope from "effect/Scope"
import * as Socket from "effect/socket/Socket"
import type { Games } from "../games.js"
import { type Answers, ask } from "./answers.js"
import type { Json } from "./json.js"
import { type Row, rowOf } from "./rows.js"
import { decodeCall, encodeToServer, type ToServer } from "./wire.js"

/** How often what is new goes out, in milliseconds. */
const beat = 100

export function link(url: string, games: Games, answers: Answers, who: { readonly host: "browser" | "server"; readonly title: string }):
Effect.Effect<void, never, Scope.Scope> {
  const program = crypto.randomUUID()

  const connection = Effect.gen(function*() {
    const socket = yield* Socket.makeWebSocket(url)
    const writer = yield* socket.writer, pull = yield* Socket.readerString(socket)
    const send = (message: ToServer) => writer.write(encodeToServer(message))
    /** What the server has, by the text of each entry, because one changes when its game becomes known. */
    let sent = new Map<number, string>()
    let told = { games: -1, logs: -1 }

    const tell = Effect.gen(function*() {
      const { changes } = games
      if (changes.games !== told.games) {
        yield* send({ _tag: "Games", games: (yield* answers.list_games({})) as readonly Json[] })
      }
      if (changes.logs !== told.logs) {
        const rows: Row[] = [], now = new Map<number, string>()
        for (const log of games.logs()) {
          const row = rowOf(log), text = JSON.stringify(row)
          now.set(row.id, text)
          if (sent.get(row.id) !== text) rows.push(row)
        }
        // The oldest entries leave both sides in the same way, so only those between others were taken back.
        const oldest = now.keys().next().value ?? Infinity
        yield* send({ _tag: "Logs", rows, gone: [...sent.keys()].filter(id => !now.has(id) && (id >= oldest || !now.size)) })
        sent = now
      }
      told = changes
    })

    yield* send({ _tag: "Hello", program, ...who })
    yield* tell
    // The last words of a program that ends, such as what broke its game.
    yield* Effect.addFinalizer(() => Effect.ignore(Effect.timeout(tell, 500)))
    yield* Effect.forkScoped(Effect.ignore(Effect.forever(Effect.andThen(Effect.sleep(beat), tell))))
    return yield* Effect.forever(Effect.flatMap(pull, chunks => Effect.forEach(chunks, chunk => {
      const call = decodeCall(chunk)
      if (call._tag === "None") return Effect.void
      const { id, params, tool } = call.value
      return ask(answers, tool, params).pipe(
        Effect.matchEffect({
          onSuccess: value => send({ _tag: "Reply", id, ok: true, value }),
          onFailure: ({ message }) => send({ _tag: "Reply", id, ok: false, value: message })
        }),
        Effect.ignore, Effect.forkScoped
      )
    }, { discard: true })))
  }).pipe(Effect.scoped)

  return connection.pipe(
    Effect.retry(Schedule.min([Schedule.exponential("200 millis"), Schedule.spaced("5 seconds")])),
    Effect.forever, Effect.ignore, Effect.provide(Socket.layerWebSocketConstructorGlobal), Effect.forkScoped, Effect.asVoid
  )
}

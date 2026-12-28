/**
 * What the server knows of the programs that run games, and how it answers from it.
 *
 * It keeps only what they logged and how their games ended, so that this outlives a page that was loaded anew. Every
 * other question goes to the program, which has the ticks.
 */
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import type { Json } from "../agent/json.js"
import { longest } from "../agent/answers.js"
import { read, type Row } from "../agent/rows.js"
import { fail, type Params, ToolError } from "../agent/tools.js"
import type { ToServer } from "../agent/wire.js"

/** Entries that are kept of each program, as many as it keeps itself. */
const longestLog = 1000

type Told = { readonly [key: string]: Json }
type Send = (call: { readonly id: number; readonly tool: string; readonly params: Json }) => Effect.Effect<void, unknown>

interface Program {
  /** A page that is loaded anew is another program, with another number. */
  readonly n: number
  readonly key: string
  host: "browser" | "server"
  title: string
  /** How to reach it, while it runs. */
  send: Send | undefined
  games: readonly Told[]
  /** What it logged, by the ids that it gave. */
  rows: Map<number, Row>
  /** Its link was made again, so it sends everything once more. */
  again: boolean
}

export type Programs = ReturnType<typeof programs>

export function programs(keep: number) {
  /** In the order in which they came. */
  let known: Program[] = []
  /** Entries of all programs are numbered in the order in which they arrive, so that `after` means the same for each. */
  let entries = 0, programs = 0, calls = 0
  const waiting = new Map<number, { readonly of: Program; readonly answer: Deferred.Deferred<Json, ToolError> }>()

  const idOf = ({ n }: Program, game: string) => game + "@" + n
  const running = (program: Program) => program.send ? program.games.filter(({ ended }) => ended === undefined) : []

  /** Which program and which of its games a name means: `Arena@2` one of them, and `Arena` the only one that runs. */
  function find(name: string | undefined): { readonly program: Program; readonly game: string } | ToolError {
    const each = (games: (program: Program) => readonly Told[]) => known.flatMap(program =>
      games(program).map(({ game }) => ({ program, game: String(game) })))
    const list = (found: ReturnType<typeof each>) => found.map(({ game, program }) => JSON.stringify(idOf(program, game))).join(", ")
    const all = each(({ games }) => games), live = each(running)
    const exact = all.find(({ game, program }) => idOf(program, game) === name)
    if (exact) return exact
    const named = (them: typeof all) => name === undefined ? them : them.filter(({ game }) => game === name)
    const several = named(live), found = several.length ? several : named(all).slice(-1)
    if (found.length === 1) return found[0]!
    if (found.length) return new ToolError({ message: `Say which \`game\`: ${list(found)}.` })
    return new ToolError({
      message: name !== undefined && all.length ? `There is no game ${JSON.stringify(name)}. There is ${list(all)}.`
        : "No game is here. Open the page of a game in a browser, or start its server, with the development tools on."
    })
  }

  const call = (program: Program, tool: string, params: Json, within: number): Effect.Effect<Json, ToolError> => Effect.suspend(() => {
    const { send } = program
    if (!send) return fail("The program that ran this game is gone. read_logs still has what it logged.")
    const id = ++calls
    return Effect.gen(function*() {
      const answer = yield* Deferred.make<Json, ToolError>()
      waiting.set(id, { of: program, answer })
      yield* Effect.catch(send({ id, tool, params }), () => fail("The program that runs this game is gone."))
      return yield* Effect.timeoutOrElse(Deferred.await(answer), {
        duration: within,
        orElse: () => fail("The game did not answer. A browser may have put its tab to sleep, or a tick may never end.")
      })
    }).pipe(Effect.ensuring(Effect.sync(() => waiting.delete(id))))
  })

  /** What `list_games` says of a program that is gone. Only how a game ended still holds. */
  const last = ({ games }: Program) => games.map(({ ended, game, kind, tick }): Told =>
    ({ game: game!, kind: kind ?? null, gone: true, ...(ended !== undefined && { tick: tick!, ended }) }))

  const listed = (program: Program) => (program.send
    ? Effect.catch(call(program, "list_games", {}, 5000), () => Effect.succeed(program.games as Json))
    : Effect.succeed(last(program) as Json)
  ).pipe(Effect.map(rows => (rows as readonly Told[]).map((row): Told =>
    ({ ...row, game: idOf(program, String(row.game)), host: program.host, ...(program.title && { title: program.title }) }))))

  function logged({ game: name, ...params }: Params<"read_logs">): Effect.Effect<Json, ToolError> {
    const of = name === undefined ? undefined : find(name)
    if (of instanceof ToolError) return Effect.fail(of)
    const rows = (of ? [of.program] : known).flatMap(program => [...program.rows.values()]
      .filter(({ game }) => !of || game === of.game)
      // An error that nobody caught belongs to a page and to none of its games.
      .map(row => ({ ...row, ...(row.game === undefined ? { program: program.n } : { game: idOf(program, row.game) }) })))
    return Effect.succeed(read(rows.sort((a, b) => a.id - b.id), params) as unknown as Json)
  }

  return {
    /** Take in what a program says on its link. The first message makes it known. */
    link(send: Send) {
      let program: Program | undefined
      return {
        hear(message: ToServer): Effect.Effect<void> {
          if (message._tag === "Hello") {
            const { host, program: key, title } = message
            program = known.find(it => it.key === key)
            if (!program) known.push(program = { n: ++programs, key, host, title, send, games: [], rows: new Map(), again: false })
            Object.assign(program, { send, title, again: true })
            return Effect.void
          }
          if (!program) return Effect.void
          switch (message._tag) {
            case "Games":
              program.games = message.games as readonly Told[]
              return Effect.void
            case "Logs": {
              const { rows } = program, { gone, rows: news } = message
              if (program.again) {
                const has = new Set(news.map(({ id }) => id)), oldest = news[0]?.id ?? Infinity
                for (const id of rows.keys()) if (id >= oldest && !has.has(id)) rows.delete(id)
                program.again = false
              }
              for (const id of gone) rows.delete(id)
              for (const row of news) rows.set(row.id, { ...row, id: rows.get(row.id)?.id ?? ++entries })
              for (const id of rows.keys()) {
                if (rows.size <= longestLog) break
                rows.delete(id)
              }
              return Effect.void
            }
            case "Reply": {
              const answer = waiting.get(message.id)?.answer
              if (!answer) return Effect.void
              return message.ok ? Deferred.succeed(answer, message.value) : Deferred.fail(answer, new ToolError({ message: String(message.value) }))
            }
            default: return message satisfies never
          }
        },
        /** The link broke. A program that still runs makes another. */
        closed: Effect.suspend(() => {
          // Its next link may be here before this one is known to be gone.
          if (program?.send !== send) return Effect.void
          program.send = undefined
          const gone = known.filter(it => !it.send)
          known = known.filter(it => it.send || gone.indexOf(it) >= gone.length - keep)
          return Effect.forEach([...waiting.values()].filter(({ of }) => of === program),
            ({ answer }) => Deferred.fail(answer, new ToolError({ message: "The program that ran this game closed before it answered." })),
            { discard: true })
        })
      }
    },

    /** Answer a tool, with the ids of this server in place of the names that a program gives its games. */
    ask(tool: string, params: unknown): Effect.Effect<Json, ToolError> {
      if (tool === "list_games") return Effect.map(Effect.forEach(known, listed, { concurrency: "unbounded" }), rows => rows.flat())
      if (tool === "read_logs") return logged(params as Params<"read_logs">)
      return Effect.suspend(() => {
        const asked = params as { readonly game?: string; readonly timeout?: number }, found = find(asked.game)
        if (found instanceof ToolError) return Effect.fail(found)
        const { game, program } = found
        const within = tool === "wait" ? (asked.timeout ?? 5000) + 5000 : tool === "step" || tool === "play" ? longest + 5000 : 10_000
        return Effect.map(call(program, tool, { ...asked, game } as Json, within), answer =>
          typeof answer === "object" && answer !== null && Object.hasOwn(answer, "game") ? { ...answer, game: idOf(program, game) } : answer)
      })
    }
  }
}

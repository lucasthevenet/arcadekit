/**
 * The answers of the program that runs the games. They come from the ticks that the tools keep already, so a game that
 * nobody asks about pays nothing for them.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Input, Message, Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Replay } from "arcadekit/replay"
import type { Game, Games, Kept } from "../games.js"
import type { Log } from "../logs.js"
import { type Host, hostOf, sessionsOf, type Simulation, tickOf } from "../source.js"
import type { Entry } from "../tracking.js"
import { at as inside, changes, compact, fit, type Json, type Path, plain, room } from "./json.js"
import { fits, read as readRows, rowOf, says } from "./rows.js"
import { type Name, type Params, ToolError } from "./tools.js"

type Action = Input.Action
type Level = Parameters<Input.Hold["move"]>[0]
/** Where an agent asks to have an action. */
type Asked = NonNullable<Params<"play">["steps"][number]["hold"]>[string]

const no = (message: string) => new ToolError({ message })
/** An entry beside other things. Its id is left out, because the server numbers entries in its own way. */
const beside = (log: Log): Json => {
  const { id: _, ...row } = rowOf(log)
  return row
}
const quoted = (names: Iterable<string>) => [...names].map(name => JSON.stringify(name)).join(", ")

/** Read the games. What a game throws while it is read is an answer too. */
const read = <A>(from: () => A): Effect.Effect<A, ToolError> => Effect.try({
  try: from,
  catch: cause => cause instanceof ToolError ? cause
    : no("The game could not be read: " + (cause instanceof Error ? cause.message : String(cause)))
})

/** The page, or a session, that a question is about. */
interface Part {
  /** The path of the node that holds the session. The page and a bare session are at the empty path. */
  readonly at: string
  readonly session: Simulation | undefined
}

/** A file, before somebody writes it. */
export interface File {
  readonly name: string
  readonly text: string
}

/** What changes before a tick: everything that is held from then on, and the messages that go out with it. */
interface Step {
  readonly held: ReadonlyMap<Action, Level>
  readonly sent: readonly Message.Sent[]
}

/** The data of a message as a JSON Schema, without the tag, which `play` has as the name of the message. */
function dataOf(message: Message.FromPlayer): Json {
  const { _tag, ...fields } = (message as unknown as { readonly fields: Schema.Struct.Fields }).fields
  const { definitions, schema } = Schema.toJsonSchemaDocument(Schema.Struct(fields), { onExcessProperty: "error" })
  return plain({ schema, ...(Object.keys(definitions).length > 0 && { definitions }) })
}

/** Where an agent wants an action, or why it cannot be there. Nothing is held for a button that is up. */
function levelOf({ control, id }: Action, value: Asked): Level | undefined {
  const within = (n: number) => {
    if (Math.abs(n) > 1) throw no(`${id} goes from -1 to 1, and not to ${n}.`)
    return n
  }
  switch (control._tag) {
    case "Button":
      if (typeof value !== "boolean") throw no(`${id} is a button. Hold it with true.`)
      return value ? 1 : undefined
    case "Axis":
      if (typeof value !== "number") throw no(`${id} is an axis. Hold it at a number from -1 to 1.`)
      return within(value)
    case "Vector":
      if (typeof value !== "object") throw no(`${id} is a vector. Hold it at {"x", "y"}, each from -1 to 1.`)
      return { x: within(value.x), y: within(value.y) }
    default: {
      const never: never = control
      throw no(`${id} is of a kind that these tools do not know: ${JSON.stringify(never)}`)
    }
  }
}

/** The steps by the tick before which each starts. All of it is checked here, so a mistake in the last one moves nothing. */
function planned({ controls, page }: Host, seat: number, steps: Params<"play">["steps"]) {
  if (seat < 0 || seat >= controls.seats) throw no(`There is no seat ${seat}. The page has ${controls.seats}, and the first is 0.`)
  if (steps.length === 0 || steps.length > 100) throw no("Give 1 to 100 `steps`.")
  const actions = new Map(controls.actions.map(action => [action.id, action]))
  const messages = new Map([...page.sessions.values()].flatMap(({ accepts }) => [...accepts]))
  const plan = new Map<number, Step>()
  let ticks = 0
  for (const { hold = {}, send = [], ticks: lasts = 1 } of steps) {
    const held = new Map<Action, Level>()
    for (const [id, value] of Object.entries(hold)) {
      const action = actions.get(id)
      if (!action) throw no(`There is no action ${JSON.stringify(id)}. ${actions.size ? "There is " + quoted(actions.keys()) + "." : "The page has none."}`)
      const level = levelOf(action, value)
      if (level !== undefined) held.set(action, level)
    }
    const sent = send.map(({ data, message: tag }) => {
      const message = messages.get(tag)
      if (!message) throw no(`No match takes a message ${JSON.stringify(tag)}. ${messages.size ? "There is " + quoted(messages.keys()) + "." : "They take none."}`)
      try {
        return Schema.decodeUnknownSync(Schema.toCodecJson(message), { onExcessProperty: "error" })(
          { ...data as object | undefined, _tag: tag }) as Message.Sent
      } catch (cause) {
        throw no(`The data does not fit ${tag}: ${(cause as Error).message}`)
      }
    })
    plan.set(ticks, { held, sent })
    ticks += lasts
  }
  if (ticks > 600) throw no(`These steps take ${ticks} ticks, and one call plays 600 at most.`)
  return { plan, ticks }
}

/** What the server asks for beside the tools. */
interface More {
  readonly file: (params: Params<"save_file">) => Effect.Effect<File, ToolError>
}
export type Answers = { readonly [K in Name]: (params: Params<K>) => Effect.Effect<Json, ToolError> } & More

/** How long a page may run nothing before a tool stops waiting for its next tick. */
const stall = 2000
/** How long `step` waits for all of its ticks. */
export const longest = 30_000

export function answers(games: Games, hidden: () => boolean): Answers {
  function gameOf(name: string | undefined): Game {
    const running = [...games.all], known = [...running, ...games.over]
    if (name !== undefined) {
      const found = known.find(game => game.name === name)
      if (found) return found
      throw no(`There is no game ${JSON.stringify(name)}. ${known.length ? "There is " + quoted(known.map(it => it.name)) + "." : "No game runs."}`)
    }
    if (running.length > 1) throw no(`Say which \`game\`: ${quoted(running.map(it => it.name))}.`)
    const only = running[0] ?? games.over.at(-1)
    if (!only) throw no("No game runs.")
    return only
  }

  function keptOf({ kept }: Game): Kept {
    if ("broken" in kept) throw no("The tools failed on this game: " + kept.broken)
    return kept
  }

  const partsOf = ({ over, source }: Game) => over?.sessions ?? sessionsOf(source)

  function partOf(game: Game, path: string | undefined, needed = false): Part {
    const host = hostOf(game.source), sessions = partsOf(game)
    if (!host) {
      if (path) throw no("This game is one session, so it has no `match`.")
      return { at: "", session: sessions.get("") }
    }
    if (path) {
      const session = sessions.get(path)
      if (session) return { at: path, session }
      const link = host.page.sessions.get(path)?.link
      throw no(link ? `This machine does not run the match. Its link is ${link.status}.`
        : `There is no match ${JSON.stringify(path)}. ${sessions.size ? "There is " + quoted(sessions.keys()) + "." : "The page has none."}`)
    }
    if (needed) {
      const [first, second] = sessions
      if (!first) throw no("The page runs no match.")
      if (second) throw no(`Say which \`match\`: ${quoted(sessions.keys())}.`)
      return { at: first[0], session: first[1] }
    }
    if (game.over) throw no(`The page is gone. ${sessions.size ? "Its matches can still be read: " + quoted(sessions.keys()) + "." : ""}`)
    return { at: "", session: undefined }
  }

  /** The commit of a match at a tick, or where the game is now. */
  function commitOf(kept: Kept, { at, session }: Part & { readonly session: Simulation }, tick = kept.cursor.held) {
    if (tick === undefined) return { tick: Math.max(kept.tracked.latest, 0), state: session.state as Session.State }
    const state = entryOf(kept, tick).commits.get(at)
    if (!state) throw no(`The match did not run in tick ${tick}.`)
    return { tick, state }
  }

  function entryOf(kept: Kept, tick: number): Entry {
    const entries = kept.tracked.entries(), found = entries.find(entry => entry.tick === tick)
    if (found) return found
    throw no(entries.length
      ? `Tick ${tick} is not kept. The ticks ${entries[0]!.tick} to ${entries.at(-1)!.tick} are.`
      : "No tick is kept yet.")
  }

  /** The nodes of a part, and the tick they are of. */
  function nodesOf(game: Game, path: string | undefined, tick: number | undefined) {
    const kept = keptOf(game), part = partOf(game, path), { session } = part
    if (!session) {
      if (tick !== undefined) throw no("A page keeps no past. Leave `tick` out, or name a `match`.")
      const { page } = hostOf(game.source)!
      return { part, tick: page.tick, state: undefined, nodes: Inspect.nodes(page) }
    }
    const commit = commitOf(kept, { ...part, session }, tick)
    return { part, ...commit, nodes: Inspect.nodes(commit.state.game) }
  }

  /** The path of a match, for an answer. */
  const named = ({ at }: Part) => at || undefined

  function part(value: Json, path: Path = []): Json {
    const found = inside(value, path)
    if ("missing" in found) throw no(`There is nothing at ${JSON.stringify(path)}: ${JSON.stringify(found.missing)} is missing.`)
    return fit(found.value)
  }

  const holds = ({ pose, props, state }: Inspect.Inspected) => compact({
    state: Object.fromEntries(state.map(({ name, value }) => [name, plain(value)])),
    pose: pose === undefined ? undefined : plain(pose), props: plain(props)
  })

  const activityOf = (entries: readonly Entry[], path?: string) => entries.flatMap(({ rows }) => rows)
    .filter(row => path === undefined || row.at === path)
    .map(({ at, from, kind, name, tick, value }) =>
      compact({ tick, kind, name, from, match: at || undefined, value: fit(plain(value)) }))

  function summary(game: Game): Json {
    const { kept, name, over, source } = game, host = hostOf(source)
    const ended = over && compact({ tick: over.tick, cause: over.cause })
    if ("broken" in kept) return compact({ game: name, failed: kept.broken, ended })
    const { cursor, tracked } = kept, sessions = partsOf(game)
    const matches = host && (over ? [...sessions].map(([path, { program, state }]) =>
      compact({ path, game: program.name, tick: state.tick, players: plain(state.roster) }))
      : [...host.page.sessions].map(([path, { link, name, running }]) => compact({
        path, game: name, ...plain(link) as object, tick: running?.state.tick,
        players: running && plain(running.state.roster)
      })))
    const session = host ? undefined : sessions.get("")
    return compact({
      game: name, kind: host ? "page" : "session", tick: over?.tick ?? tickOf(source),
      kept: tracked.oldest === undefined ? undefined : { from: tracked.oldest, to: tracked.latest },
      hz: Math.round(1000 / tracked.report().summary.budgetMs),
      ...(over ? { ended } : { paused: host ? cursor.paused : undefined, at: cursor.held, hidden: host && hidden() ? true : undefined }),
      players: session && plain(session.state.roster), matches
    })
  }

  /** The clock of a page that can run now. */
  function clockOf(game: Game) {
    const kept = keptOf(game), host = hostOf(game.source)
    if (game.over) throw no("The game has ended." + (game.over.cause ? " It broke: " + game.over.cause : ""))
    if (!host) throw no("No page runs this session, so there is no clock to stop. Read an earlier tick with `tick` instead.")
    return kept
  }
  const awake = () => { if (hidden()) throw no("The tab of the game is hidden, and a hidden page runs no ticks. Bring it to the front.") }
  /** Wait until all of these ticks have run, or the page runs no more of them. It fails when the game ends first. */
  const until = (game: Game, ticks: number, ran: () => number) => Effect.gen(function*() {
    const begun = Date.now()
    let last = 0, moved = begun
    while (last < ticks && !game.over && Date.now() - moved < stall && Date.now() - begun < longest) {
      yield* Effect.sleep(10)
      const now = ran()
      if (now > last) moved = Date.now()
      last = now
    }
    // It fails with how the game ended.
    if (game.over) yield* read(() => clockOf(game))
    return last
  })
  const online = ({ source }: Game) => [...hostOf(source)?.page.sessions.values() ?? []].some(({ link }) => link.room !== null)
    ? "Other machines play a match of this page, and go on without this one." : undefined

  /** The page of a game that somebody can play. */
  function playable(game: Game): Host {
    const host = hostOf(game.source)
    if (!host) throw no("Nobody sits at this game, because no page runs it. Play on the page of a player who joined it.")
    clockOf(game)
    return host
  }

  return {
    list_games: () => read(() => [...games.all, ...games.over].map(summary)),

    read_logs: params => read(() => {
      const name = params.game === undefined ? undefined : gameOf(params.game).name
      return readRows(games.logs().map(rowOf).filter(row => name === undefined || row.game === name), params) as unknown as Json
    }),

    list_activity: ({ from = -Infinity, game: name, kind, limit = 50, match, text, to = Infinity }) => read(() => {
      const game = gameOf(name), kept = keptOf(game)
      const path = match === undefined ? undefined : partOf(game, match, true).at
      const found = activityOf(kept.tracked.entries().filter(({ tick }) => tick >= from && tick <= to), path)
        .filter(row => (kind === undefined || row.kind === kind) && says(row, text))
      return { game: game.name, total: found.length, rows: room(found.slice(-limit), true) }
    }),

    get_profile: ({ game: name }) => read(() => {
      const game = gameOf(name), { frames, network, summary, ticks } = keptOf(game).tracked.report()
      const parts = new Map<string, { match: string | undefined; name: string; phase: string; total: number; worst: number; runs: number }>()
      for (const { nodes } of ticks) {
        for (const { at, timings } of nodes) {
          for (const { count, ms, name, phase } of timings) {
            const key = [at, phase, name].join("\n")
            const sum = parts.get(key) ?? { match: at || undefined, name, phase, total: 0, worst: 0, runs: 0 }
            parts.set(key, sum)
            sum.total += ms
            sum.worst = Math.max(sum.worst, ms)
            sum.runs += count
          }
        }
      }
      const drawn = frames.length || 1
      return compact({
        game: game.name, ticks: ticks.length && { from: ticks[0]!.tick, to: ticks.at(-1)!.tick }, ...plain(summary) as object,
        slowest: ticks.filter(({ ms }) => ms !== null).sort((a, b) => b.ms! - a.ms!).slice(0, 5).map(({ ms, tick }) => ({ tick, ms: ms! })),
        // A node reports after the systems in it, so its time holds theirs.
        parts: [...parts.values()].sort((a, b) => b.total - a.total).slice(0, 30).map(({ match, name, phase, runs, total, worst }) =>
          compact({ match, name, phase, meanMs: total / ticks.length, worstMs: worst, runs })),
        frames: frames.length ? {
          drawn: frames.length, meanDrawMs: frames.reduce((sum, { drawMs }) => sum + drawMs, 0) / drawn,
          worstDrawMs: Math.max(...frames.map(({ drawMs }) => drawMs))
        } : undefined,
        memory: ticks.length ? plain(ticks.at(-1)!.memory) : undefined, network: network && plain(network)
      })
    }),

    get_tick: ({ game: name, path, tick }) => read(() => {
      const game = gameOf(name), kept = keptOf(game)
      const entry = entryOf(kept, tick ?? kept.cursor.held ?? kept.tracked.latest)
      return part(compact({
        game: game.name, tick: entry.tick, ms: entry.ms, budgetMs: kept.tracked.report().summary.budgetMs,
        spent: entry.nodes.map(({ at, ms, timings }) => compact({ match: at || undefined, ms, timings: plain(timings) })),
        matches: hostOf(game.source) && [...entry.commits].map(([path, state]) =>
          ({ path, tick: state.tick, players: plain(state.roster) })),
        activity: activityOf([entry]), logs: kept.logs().filter(log => log.tick === entry.tick).map(beside),
        memory: plain(entry.memory), network: entry.network && plain(entry.network)
      }), path)
    }),

    list_nodes: ({ game: name, limit = 50, match, tick, type, under }) => read(() => {
      const game = gameOf(name), found = nodesOf(game, match, tick)
      const rows = found.nodes.filter(({ path, type: is }) => (type === undefined || is === type) &&
        (under === undefined || path === under || path.startsWith(under + "/")))
      return compact({
        game: game.name, match: named(found.part), tick: found.tick, total: rows.length,
        nodes: rows.slice(0, limit).map(({ id, owner, path, seat, type, world }) => compact({
          id, path, type, player: owner?.id, seat: seat?.id, world: world ? true : undefined
        }))
      })
    }),

    get_node: ({ game: name, match, node, path, tick }) => read(() => {
      const game = gameOf(name), { nodes, part: of, state, tick: when } = nodesOf(game, match, tick)
      const it = nodes.find(({ id, path }) => id === node || path === node)
      if (!it) throw no(`There is no node ${JSON.stringify(node)} in tick ${when}. list_nodes has their paths.`)
      const link = of.session ? undefined : hostOf(game.source)?.page.sessions.get(it.path)?.link
      return part(compact({
        game: game.name, match: named(of), tick: when, id: it.id, path: it.path, type: it.type, ...holds(it),
        player: it.owner && plain(it.owner), seat: it.seat?.id, link: link && plain(link),
        world: it.world && { entities: Inspect.world(it.world)?.size ?? 0 },
        ...(state && it === nodes[0] && {
          matchTick: state.tick, seed: state.seed, players: plain(state.players), shows: plain(state.model)
        })
      }), path)
    }),

    diff_nodes: ({ from, game: name, limit = 50, match, to }) => read(() => {
      const game = gameOf(name), kept = keptOf(game), found = partOf(game, match, true)
      const of = { ...found, session: found.session! }
      const at = (tick: number | undefined) => {
        const commit = commitOf(kept, of, tick)
        return {
          tick: commit.tick,
          nodes: new Map(Inspect.nodes(commit.state.game).map(node => [node.id, {
            id: node.id, path: node.path, type: node.type,
            held: { ...holds(node), ...(node.world && { entities: Inspect.world(node.world)?.size ?? 0 }) }
          }]))
        }
      }
      const before = at(from), after = at(to)
      const brief = ({ id, path, type }: { readonly id: number; readonly path: string; readonly type: string }) => ({ id, path, type })
      const changed = [...after.nodes.values()].flatMap(node => {
        const was = before.nodes.get(node.id)
        return was ? [...changes(was.held, node.held)].map(({ from, path, to }) => compact({
          node: node.path, path: plain(path), from: from === undefined ? undefined : fit(from), to: to === undefined ? undefined : fit(to)
        })) : []
      })
      return compact({
        game: game.name, match: named(of), from: before.tick, to: after.tick,
        came: [...after.nodes.values()].filter(({ id }) => !before.nodes.has(id)).map(brief).slice(0, limit),
        gone: [...before.nodes.values()].filter(({ id }) => !after.nodes.has(id)).map(brief).slice(0, limit),
        total: changed.length, changed: room(changed.slice(0, limit), false)
      })
    }),

    query_world: ({ after, game: name, limit = 50, match, node, tick, with: wanted = [] }) => read(() => {
      const game = gameOf(name), found = nodesOf(game, match, tick)
      const worlds = found.nodes.filter(it => it.world && (node === undefined || it.path === node))
      if (!worlds.length) throw no(node === undefined ? "No node here holds an ECS world." : `The node ${JSON.stringify(node)} holds no ECS world.`)
      if (worlds.length > 1) throw no(`Say which \`node\`: ${quoted(worlds.map(({ path }) => path))}.`)
      const world = worlds[0]!.world!, first = Inspect.world(world, after)
      const rows: Record<string, Json>[] = []
      for (let seen = after === undefined ? first : step(first?.next); seen?.entity && rows.length < limit; seen = step(seen.next)) {
        const { components, entity, relations } = seen
        if (!wanted.every(name => Object.hasOwn(components, name))) continue
        rows.push(compact({
          index: entity.index, generation: entity.generation, components: plain(components),
          relations: Object.keys(relations).length ? plain(relations) : undefined
        }))
      }
      function step(index: number | undefined) { return index === undefined ? undefined : Inspect.world(world, index) }
      return compact({
        game: game.name, match: named(found.part), tick: found.tick, node: worlds[0]!.path, live: first?.size,
        entities: room(rows, false), resources: fit(plain(first?.resources ?? {})), systems: plain(first?.systems ?? [])
      })
    }),

    pause: ({ game: name, tick }) => read(() => {
      const game = gameOf(name), kept = clockOf(game), { cursor } = kept
      // A tick that is gone would leave the game where it is, which is not what was asked for.
      if (tick !== undefined) entryOf(kept, tick)
      cursor.hold("agent", tick ?? Math.max(kept.tracked.latest, 0))
      return compact({
        game: game.name, paused: true, tick: cursor.held,
        note: cursor.undrawn ? "The page could not draw this tick, so it shows the newest one." : online(game)
      })
    }),

    step: ({ game: name, ticks = 1 }) => Effect.gen(function*() {
      const { game, kept, start } = yield* read(() => {
        const game = gameOf(name), kept = clockOf(game)
        awake()
        const start = kept.tracked.latest
        kept.cursor.run("agent", ticks)
        return { game, kept, start }
      })
      const { tracked } = kept
      const ran = yield* until(game, ticks, () => Math.max(0, tracked.latest - Math.max(start, 0)))
      return compact({
        game: game.name, paused: true, ran, tick: tracked.latest,
        note: ran < ticks ? `The page ran only ${ran} of ${ticks} ticks in time. The rest may still run.` : online(game)
      })
    }),

    resume: ({ game: name }) => read(() => {
      const game = gameOf(name), { cursor, tracked } = clockOf(game)
      cursor.resume()
      return compact({
        game: game.name, paused: false, tick: tracked.latest,
        note: hidden() ? "The tab is hidden, so it runs no ticks until somebody looks at it." : undefined
      })
    }),

    wait: ({ activity, game: name, log, since, tick, timeout = 5000 }) => Effect.gen(function*() {
      const { game, look } = yield* read(() => {
        if ([activity, log, tick].filter(it => it !== undefined).length !== 1) throw no("Give one of `tick`, `log` and `activity`.")
        const game = gameOf(name), { cursor, logs, tracked } = keptOf(game)
        const last = logs().at(-1)?.id ?? -1, newest = tracked.latest
        const look = (): Json | undefined => {
          if (tick !== undefined) return tracked.latest >= tick ? tick : undefined
          if (log) {
            const row = logs().find(row => (since === undefined ? row.id > last : (row.tick ?? -1) > since) && fits(rowOf(row), log))
            return row && beside(row)
          }
          return activityOf(tracked.entries().filter(entry => entry.tick > (since ?? newest)))
            .find(row => (activity!.kind === undefined || row.kind === activity!.kind) && says(row, activity!.text))
        }
        if (look() === undefined && !game.over) {
          if (hostOf(game.source) && cursor.paused) throw no("The game is paused, so nothing will happen. Call step or resume.")
          if (hostOf(game.source)) awake()
        }
        return { game, look }
      })
      const end = Date.now() + timeout
      let found = yield* read(look)
      while (found === undefined && !game.over && Date.now() < end) {
        yield* Effect.sleep(20)
        found = yield* read(look)
      }
      return yield* read(() => compact({
        game: game.name, met: found !== undefined, tick: game.over?.tick ?? keptOf(game).tracked.latest, found,
        ended: game.over && compact({ tick: game.over.tick, cause: game.over.cause })
      }))
    }),

    list_actions: ({ game: name }) => read(() => {
      const game = gameOf(name), { controls, page } = playable(game)
      return {
        game: game.name, seats: controls.seats,
        actions: controls.actions.map(({ control, id }) => compact({
          action: id, kind: control._tag.toLowerCase(), repeats: control._tag === "Button" && control.repeat ? true : undefined
        })),
        messages: [...page.sessions].flatMap(([match, { accepts }]) =>
          [...accepts.values()].map(message => ({ match, message: message.tag, data: dataOf(message) })))
      }
    }),

    play: ({ game: name, seat = 0, steps }) => Effect.gen(function*() {
      const { game, host, kept, plan, ticks } = yield* read(() => {
        const game = gameOf(name), host = playable(game)
        awake()
        return { game, host, kept: keptOf(game), ...planned(host, seat, steps) }
      })
      const { cursor, tracked } = kept, holds = new Map<Action, Input.Hold>()
      let ran = 0, from: number | undefined
      const change = ({ held, sent }: Step) => {
        for (const [action, hold] of holds) {
          if (held.has(action)) continue
          hold.end()
          holds.delete(action)
        }
        for (const [action, level] of held) {
          const hold = holds.get(action)
          if (hold) hold.move(level)
          else holds.set(action, host.controls.hold(seat, action, level))
        }
        for (const message of sent) host.controls.tell(seat, message)
      }
      const nothing: Step = { held: new Map(), sent: [] }
      // The next step starts between two ticks, so each one lasts exactly as long as it says.
      const playing = Effect.acquireRelease(Effect.sync(() => {
        change(plan.get(0)!)
        return host.clock.watch({
          ticked(tick) {
            if (ran === ticks) return
            from ??= tick
            ran++
            const next = ran === ticks ? nothing : plan.get(ran)
            if (next) change(next)
          }
        })
      }), leave => Effect.sync(() => {
        leave()
        change(nothing)
      }))
      yield* Effect.scoped(Effect.andThen(playing, Effect.suspend(() => {
        if (cursor.paused) cursor.run("agent", ticks)
        return until(game, ticks, () => ran)
      })))
      return compact({
        game: game.name, paused: cursor.paused, ran, from, tick: tracked.latest,
        note: ran < ticks ? `The page ran only ${ran} of ${ticks} ticks in time. Everything is let go now.`
          : cursor.paused ? online(game) : undefined
      })
    }),

    file: ({ game: name, kind, match, tick }) => read(() => {
      const game = gameOf(name), kept = keptOf(game)
      if (kind === "profile") return { name: `${game.name}-${kept.tracked.latest}.profile`, text: JSON.stringify(kept.tracked.report()) }
      const { at, session } = partOf(game, match, true)
      if (kind === "recording") {
        const recording = session!.recording()
        if (!recording) throw no("This match does not record. Start it with `record: true`.")
        return { name: `${session!.program.name}-${session!.state.tick}.replay`, text: Replay.encode(recording) }
      }
      const commit = commitOf(kept, { at, session: session! }, tick)
      return { name: `${session!.program.name}-${commit.state.tick}.checkpoint`, text: Inspect.save(session!, commit.state) }
    })
  }
}

/** Answer a question that came by its name. */
export const ask = (from: Answers, tool: string, params: unknown): Effect.Effect<Json, ToolError> =>
  Object.hasOwn(from, tool)
    ? (from[tool as Name] as (params: unknown) => Effect.Effect<Json, ToolError>)(params)
    : Effect.fail(no("This version of the game has no tool " + tool))

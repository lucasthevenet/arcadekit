/**
 * The local tier: the scenes of one machine, the sessions they select, and the host tick that joins the two.
 *
 * A host tick samples the devices, routes the raw frames over the local tree, advances every session with what is
 * left, runs the local scenes on the events those sessions confirmed, and commits. Local scenes read the simulation
 * through the session node their tree grafts it onto, and reach it only with a player message in the next frame.
 */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import { type Frame, neutral } from "../../input/frame.js"
import { TickFailed } from "../errors.js"
import { Id as PlayerId } from "../roster.js"
import { recordOf } from "./contract.js"
import { program } from "./program.js"
import type { Fact, Foreign, Inside, Input, Link, Live, Node, Note, Record_, Seat, State } from "./records.js"
import { inside } from "./records.js"
import { route, strongest } from "./routing.js"
import { type AnyScreen, type Snapshot, snapshots, type Taken } from "./screen.js"
import { open, type Running } from "./session.js"
import { Transport } from "../../Session.js"
import { join as joinMatch, type Client } from "../../server/SessionHost.js"

const seatIds = (count: number) => Array.from({ length: count }, (_, slot) => PlayerId.make(String(slot)) as string)

/** A message a view raised, on its way to the node whose view raised it. */
export interface Raised {
  readonly path: string
  readonly message: { readonly _tag: string }
  readonly seat?: number
}

export interface Options {
  /** Stations on this machine. Seat n of a session plays its roster slot n. */
  readonly seats?: number
  readonly seed?: number
  /** Seconds one tick stands for. */
  readonly dt?: number
  /** Record every session in replay format 9. */
  readonly record?: boolean
  /** Action ids no scene may capture. */
  readonly globals?: readonly string[]
  /** Mounted above the root, which is how `Input.Bindings` is in scope without being wired. */
  readonly above?: readonly { readonly scene: Record_; readonly props?: Readonly<Record<string, unknown>> }[]
}

export interface Shell {
  /** The last local commit. */
  readonly state: State
  /** Every node of the tree, local and simulated, as its view sees it. */
  readonly snapshots: () => ReadonlyMap<string, Snapshot>
  /** The root of the tree, for a host that mounts one component. */
  readonly root: () => Snapshot
  /** One host tick from the raw frame of each seat. */
  readonly tick: (raw: Readonly<Record<string, Frame>>) => Effect.Effect<void, TickFailed, Scope.Scope>
  /** Deliver what a view raised. An inert view is ignored, as a capture of everything makes it. */
  readonly raise: (raised: Raised) => void
  /** The sessions behind the tree, by the path of the node that selected them. */
  readonly sessions: ReadonlyMap<string, Running>
  /** How each session stands with its room, by the path of the node that selected it. */
  readonly links: ReadonlyMap<string, Link>
  readonly seats: readonly Seat[]
}

/**
 * Open a local tree on a root screen. Construction is synchronous: a local scene that loads data receives it as
 * props, and only `tick` is an Effect, because a handler of a local scene may start one.
 */
export function shell(screen: AnyScreen, options: Options = {}): Shell {
  const record = recordOf(screen.logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.local")
  const { seats: count = 1, seed = 1, dt, record: keep = false, globals = [], above = [] } = options
  const seats = seatIds(count)
  const sessions = new Map<string, Running>()
  /** The online sessions, which are driven through their link instead of ticked alone. */
  const clients = new Map<string, Client>()
  const links = new Map<string, Link>()
  /**
   * The life of each session node that has a session, or has asked a room for one: its mount serial. A node that is
   * deselected and selected again is another life, so it joins once more and the first join can no longer land.
   */
  const life = new Map<string, number>()
  /** The scope one join holds its link in. Closing it leaves the room and releases whatever the transport opened. */
  const scopes = new Map<string, Scope.Closeable>()
  /** Scopes whose node is gone. The next tick closes them, outside the fibers that run in them. */
  const closing: Scope.Closeable[] = []
  const joining: { readonly path: string; readonly mounted: number; readonly child: Parameters<typeof open>[0] }[] = []
  const plans = new Map<string, unknown>()
  const given = new Map<string, Input>()
  /** Which station of this machine speaks for the roster member an online session was given. */
  const talking = new Map<string, number>()
  const pending = new Map<string, Note[]>()

  // The host's own root holds whatever it mounts above the application, and the application itself.
  const where = above.length === 0 ? record.name : `Host/${record.name}`
  const top: Record_ = above.length === 0 ? record : Object.freeze({
    name: "Host",
    owner: "shared" as const,
    children: () => [...above, { scene: record, name: "root", view: screen }]
  })

  const game = program(top, {
    tier: "local",
    globals,
    ...(dt !== undefined && { dt }),
    ...(above.length === 0 && { view: screen }),
    inside: (path, plan) => {
      plans.set(path, plan)
      const running = sessions.get(path)
      if (!running) return undefined
      return { nodes: running.program.nodes(running.state).map(foreign), roster: running.state.roster } satisfies Inside
    }
  })

  let state = game.start(seats, seed)
  /** The commit before the last one, which is what a renderer view interpolates from. */
  let before = state
  const previous = new Map<string, State>()
  let last: Input = { roster: seats, frames: {} }
  reconcile()

  const queue = (seat: string) => {
    const found = pending.get(seat)
    if (found) return found
    const made: Note[] = []
    pending.set(seat, made)
    return made
  }

  /** Forget one life of a session node and queue the scope its link lives in for closing. */
  function release(path: string) {
    life.delete(path)
    sessions.delete(path)
    clients.delete(path)
    talking.delete(path)
    links.delete(path)
    const scope = scopes.get(path)
    if (scope === undefined) return
    scopes.delete(path)
    closing.push(scope)
  }

  /** Open a session for every session node the commit selected, and close the ones it dropped. */
  function reconcile() {
    const wanted = new Map<string, number>()
    for (const live of game.nodes(state)) {
      if (live.session === undefined) continue
      const { path, mounted } = live.node
      wanted.set(path, mounted)
      // Another life of the same path is another session: the old one goes before the new one opens.
      if (life.get(path) === mounted) continue
      release(path)
      life.set(path, mounted)
      const child = live.session as Parameters<typeof open>[0]
      if (child.session.mode === "online") {
        // The room answers out of tick, so the session's subtree stays unmounted until it does.
        links.set(path, { room: child.session.room ?? null, status: "connecting", member: null })
        joining.push({ path, mounted, child })
        continue
      }
      sessions.set(path, open(child, { record: keep, ...(dt !== undefined && { dt }) }))
      links.set(path, { room: null, status: "live", member: seats[0] ?? null })
    }
    for (const [path, mounted] of [...life]) {
      if (wanted.get(path) !== mounted) release(path)
    }
  }

  /** Mark a link as ended and take its session out of the tree, which unmounts the subtree below it. */
  function ended(path: string, status: "lost" | "desynced", reason: string) {
    const link = links.get(path)
    if (link) links.set(path, { ...link, status, reason })
    sessions.delete(path)
    clients.delete(path)
    talking.delete(path)
    // The node keeps its life, so nothing retries by itself, but the room hears that this peer has gone.
    const scope = scopes.get(path)
    if (scope === undefined) return
    scopes.delete(path)
    closing.push(scope)
  }

  /** Ask the room for a link, then run the match on it. One life asks once; losing the link does not retry. */
  function joinRoom(path: string, mounted: number, child: Parameters<typeof open>[0]) {
    return Effect.gen(function*() {
      const transport = yield* Transport
      const room = child.session.room ?? ""
      const given = yield* transport.join(room, { seats: count })
      const client = yield* joinMatch(child.logic, given.connection, {
        match: room,
        player: given.member,
        signature: given.signature ?? "",
        ...(given.maxPlayers !== undefined && { maxPlayers: given.maxPlayers }),
        record: keep,
        ...(dt !== undefined && { dt })
      })
      // The node may have been deselected while the room answered. That join belongs to a life that is over.
      if (life.get(path) !== mounted) return
      clients.set(path, client)
      sessions.set(path, client.session)
      talking.set(path, given.seat ?? 0)
      links.set(path, { room, status: "live", member: given.member })
      yield* Effect.never
    }).pipe(Effect.catchCause(cause => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.void
      const error = Cause.squash(cause)
      const desync = (error as { readonly _tag?: string } | null)?._tag === "Desync"
      return Effect.sync(() => {
        if (life.get(path) === mounted) ended(path, desync ? "desynced" : "lost", String(error))
      })
    }))
  }

  function tick(raw: Readonly<Record<string, Frame>>) {
    return Effect.gen(function*() {
      const input: Input = { roster: seats, frames: raw }
      // The local pass: what each session is left of each seat's raw frame, plus what local scenes sent it last tick.
      const passed = new Map<string, Readonly<Record<string, Frame>>>()
      for (const path of sessions.keys()) {
        passed.set(path, Object.fromEntries(seats.map(seat => [seat, game.pass(state, input, path, seat)])))
      }
      const confirmed: Fact[] = []
      for (const [path, running] of sessions) {
        given.set(path, { roster: running.state.roster, frames: passed.get(path) ?? {} })
        previous.set(path, running.state)
        const client = clients.get(path)
        if (client === undefined) yield* running.tick(passed.get(path) ?? {})
        else {
          // An online session speaks for one station of this machine, the one the room gave a roster member.
          const seat = seats[talking.get(path) ?? 0] ?? seats[0]!
          const outcome = yield* Effect.exit(client.advance(passed.get(path)?.[seat] ?? neutral))
          if (Exit.isFailure(outcome)) {
            const error = Cause.squash(outcome.cause) as { readonly _tag?: string }
            // What the session confirmed before it broke is still a fact, so the tree hears it before it goes.
            confirmed.push(...running.drain())
            ended(path, error?._tag === "Desync" ? "desynced" : "lost", String(error))
            continue
          }
        }
        confirmed.push(...running.drain())
      }
      const started: { readonly seat: string; readonly node: Node; readonly effect: unknown }[] = []
      const frames = Object.fromEntries(seats.map(seat => {
        const notes = pending.get(seat) ?? []
        const frame = raw[seat] ?? neutral
        return [
          seat,
          notes.length === 0 ? frame : { ...frame, messages: [...frame.messages, ...notes] as Frame["messages"] }
        ]
      }))
      pending.clear()
      last = { roster: seats, frames, confirmed }
      const nodes = new Map(state.nodes.map(node => [node.path, node]))
      before = state
      try {
        state = game.tick(state, last, {
          ran: (path, effect, seat) => started.push({ node: nodes.get(path)!, effect, seat }),
          submitted: (at, note, seat) => sessions.get(at)?.post(seat, note)
        })
      } catch (cause) {
        return yield* Effect.fail(
          cause instanceof TickFailed ? cause : new TickFailed({ tick: state.tick + 1, cause })
        )
      }
      reconcile()
      // A node that is gone takes its link with it, which is what leaves the room.
      for (const scope of closing.splice(0)) yield* Scope.close(scope, Exit.void)
      // A room answers out of tick, so a join runs beside the tree and installs its session when it lands.
      while (joining.length > 0) {
        const next = joining.shift()!
        if (life.get(next.path) !== next.mounted) continue
        // Each join owns a scope, so deselecting the child closes exactly that link and nothing else.
        const scope = yield* Scope.fork(yield* Effect.scope)
        scopes.set(next.path, scope)
        // `Session.online` declares `Transport` in its own requirements, so the screen already carries it here.
        const run = (joinRoom(next.path, next.mounted, next.child) as Effect.Effect<void, never, Scope.Scope>)
          .pipe(Scope.provide(scope))
        yield* Effect.forkIn(run, scope)
      }
      // An Effect runs outside the tick. Its result comes back as a message in a later frame of the seat it ran for.
      // The scene may be gone by then. Another life of the same path never hears it.
      for (const { node: { path, mounted }, effect, seat } of started) {
        yield* Effect.forkScoped(Effect.flatMap(effect as Effect.Effect<unknown>, result =>
          Effect.sync(() => {
            const tag = (result as { readonly _tag?: string } | null)?._tag
            if (typeof tag !== "string") return
            if (state.nodes.some(node => node.path === path && node.mounted === mounted)) {
              queue(seat).push({ to: path, tag, body: result })
            }
          })).pipe(Effect.catchCause(cause =>
            Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`An effect of ${path} failed`, cause))))
      }
    })
  }

  /** What `$.input` holds at a node of a session, through that session's own routing of the frames it was given. */
  function reading(at: string, within: string): Readonly<Record<string, number>> {
    const running = sessions.get(at)
    const input = given.get(at)
    return running && input ? running.program.reading(running.state, input, within) : {}
  }

  /** Every node of the tree as its view sees it: the committed models, the reads, and what each view may draw. */
  function taken(): readonly Taken[] {
    const order = game.nodes(state)
    const here = order.filter(live => live.remote === undefined)
    const { hears, modal } = route(here, state.spent, last, globals)
    const read = (target: Live) =>
      target.scene.shares ? target.scene.shares({ model: target.node.model, props: target.props }) : target.node.model
    const paths = new Map(order.map(live => [live, live.node.path]))
    const earlier = new Map(before.nodes.map(node => [node.path, node]))
    /** The model of a node at the commit before this one. A node mounted at this commit has none. */
    const was = (live: Live) => {
      const saved = live.remote === undefined
        ? earlier.get(live.node.path)
        : previous.get(live.remote.at)?.nodes.find(node => node.path === live.remote!.within)
      return saved?.mounted === live.node.mounted ? saved : undefined
    }
    return order.flatMap((live): Taken[] => {
      if (live.session !== undefined) return [] // A session stands for the simulation grafted onto it.
      // A session's stand-in holds the slot and the place; the simulation's root is what the view draws there.
      const stands = live.parent?.session !== undefined ? live.parent : undefined
      const up = stands ? stands.parent : live.parent
      const slot = stands ? stands.slot : live.slot
      return [{
        path: live.node.path,
        name: live.scene.name,
        key: live.node.key,
        mounted: live.node.mounted,
        tick: live.remote === undefined ? state.tick : sessions.get(live.remote.at)?.state.tick ?? state.tick,
        model: live.node.model,
        ...(was(live) && { previous: was(live)!.model }),
        ...(live.node.world !== undefined && { world: live.node.world }),
        props: live.props,
        seats: (live.seats ?? seats.map((player, seat) => ({ seat, player }))) as Taken["seats"],
        inert: modal !== undefined && !inside(live, modal),
        // A simulation routes its own pass, so a node inside a session reads what that session gave it.
        input: live.remote === undefined
          ? Object.fromEntries((live.scene.input ?? []).map(action => [action, strongest(hears, last, live, action)]))
          : reading(live.remote.at, live.remote.within),
        links: new Map(live.children.flatMap(child =>
          child.session !== undefined && child.slot !== undefined && links.has(child.node.path)
            ? [[child.slot, links.get(child.node.path)!] as const]
            : [])),
        get: (scene, key) => {
          const target = look(live, scene).find(it => key === undefined || it.node.key === key)
          return target && read(target)
        },
        all: scene => new Map(look(live, scene).map(it => [it.node.key, read(it)])),
        ...(slot !== undefined && { slot }),
        ...(up && paths.get(up) !== undefined && { parent: paths.get(up)! }),
        ...(live.remote && { remote: live.remote })
      }]
    })
  }

  return {
    get state() { return state },
    get sessions() { return sessions },
    get links() { return links },
    seats: seats.map((player, seat) => Object.freeze({ seat, player })),
    snapshots: () => snapshots(taken()),
    root() {
      // The application's own root, not the host's: a view asks for the slots its logic selected.
      return snapshots(taken()).get(where)!
    },
    tick,
    raise({ path, message, seat }) {
      const order = game.nodes(state)
      const live = order.find(it => it.node.path === path && it.session === undefined)
      if (!live) return
      const here = order.filter(it => it.remote === undefined)
      const { modal } = route(here, state.spent, last, globals)
      // A capture of everything makes the views outside it inert. A node with no view is the host's, not a view's.
      if (live.view !== undefined && modal !== undefined && !inside(live, modal)) return
      // A view speaks for the player who owns its scene, else for the seat that opened it, else for the first seat.
      const speaker = live.owner ?? live.node.opener
      const who = seat !== undefined ? seats[seat] ?? seats[0]!
        : speaker !== null && seats.includes(speaker) ? speaker : seats[0]!
      if (live.remote !== undefined) {
        sessions.get(live.remote.at)?.post(who, { to: live.remote.within, tag: message._tag, body: message })
        return
      }
      queue(who).push({ to: path, tag: message._tag, body: message })
    }
  }
}

/** The reader's children, then each ancestor's children, nearest first, then the root. A session is transparent. */
function look(reader: Live, name: string): readonly Live[] {
  const under = (live: Live): readonly Live[] =>
    live.children.flatMap(child => child.session === undefined ? [child] : child.children)
  for (let at: Live | undefined = reader; at; at = at.parent) {
    const found = under(at).filter(live => live !== reader && live.scene.name === name)
    if (found.length > 0) return found
    if (!at.parent && at !== reader && at.scene.name === name) return [at]
  }
  return []
}

/** One simulation node as the local tree sees it. */
const foreign = (live: Live & { readonly node: Node }): Foreign => ({
  node: live.node,
  scene: live.scene,
  props: live.props,
  owner: live.owner,
  within: live.node.path,
  under: live.parent?.node.path,
  ...(live.slot !== undefined && { slot: live.slot })
})

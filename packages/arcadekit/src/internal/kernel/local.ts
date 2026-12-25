/**
 * The local tier: the scenes of one machine, the sessions they select, and the host tick that joins the two.
 *
 * A host tick samples the devices, routes the raw frames over the local tree, advances every session with what is
 * left, runs the local scenes on what the scenes of those sessions emitted, and commits. Local scenes read the
 * simulation through the session node their tree grafts it onto, and reach it only by pressing its input, which enters
 * the raw frame of their seat before that frame is routed.
 *
 * What a session predicts is drawn and never acted on. The local tree holds the newest commit each session has
 * confirmed, so local scenes read, hear, start and stop on that alone, and `graft.ts` builds the tree a player is shown.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as Command from "../../commands/Command.js"
import type { Pressable } from "../../input/actions.js"
import { type Frame, neutral, raise } from "../../input/frame.js"
import type * as Policy from "../../Policy.js"
import { TickFailed } from "../errors.js"
import { isChosen, pressable } from "../input.js"
import { Id as PlayerId } from "../../Player.js"
import { compiledOf, recordOf } from "./contract.js"
import { foresee } from "./graft.js"
import { program, type ProgramOptions } from "./program.js"
import type {
  Fact, Foreign, Inside, Input, Link, Live, Node, Note, Paused, Probe, Record_, Seat, Source, State
} from "./records.js"
import { receive, shownBy, type Peer } from "../../replication/peer.js"
import { inside, sameSource } from "./records.js"
import { route, strongest } from "./routing.js"
import { type AnyScreen, type Snapshot, snapshots, type Taken } from "./screen.js"
import { open, type Running } from "./session.js"
import { readsOf, sharing } from "./turn.js"
import { type Asked, Transport } from "../../Session.js"
import { join as joinMatch, type Client } from "../../server/SessionHost.js"

/** A session some scene of the tree selected as its child. */
type Selected = Parameters<typeof open>[0]

const seatIds = (count: number) => Array.from({ length: count }, (_, slot) => PlayerId.make(String(slot)) as string)

/** What a room is told of the child that wants to join it. */
function asked({ logic, session }: Selected, seats: number): Asked {
  const { name, props } = compiledOf(logic.contract)!.options
  return { seats, scene: name, props: props ? Schema.encodeUnknownSync(Schema.toCodecJson(props))(session.props) : {} }
}

/** What a command or a feed hands back: the message, the seat whose frame carries it, and what it came from. */
interface Reply {
  readonly result: unknown
  readonly seat: string
  readonly source: Source
}

/** What one host tick put on the screen, for the views drawn between it and the next one. */
interface Shown {
  /** The local scenes, by path. */
  readonly local: ReadonlyMap<string, Pick<Live, "node" | "props" | "parts">>
  /** Both commits of each session, by the path of its node. */
  readonly sessions: ReadonlyMap<string, Inside>
}

/** The request an effect takes the place of. Of all schedules, only `Command.latest` replaces what ran before. */
const replaces = (effect: unknown): Source | undefined =>
  effect instanceof Command.Request && effect.schedule.mode === "latest"
    ? { kind: "request", key: effect.schedule.key }
    : undefined

/** What a view raised: input for every scene that listens to it, or a message for the view's own local scene. */
export interface Raised {
  readonly path: string
  readonly message: { readonly _tag: string } | Pressable
  readonly seat?: number
}

export interface Options<E = never, R = never> {
  /** Stations on this machine. Seat n of a session plays its roster slot n. */
  readonly seats?: number
  readonly seed?: number
  /** Seconds one tick stands for. */
  readonly dt?: number
  /** Record every session as a recording. */
  readonly record?: boolean
  /** Action ids no scene may capture. */
  readonly globals?: readonly string[]
  /**
   * Policies of every session this tree opens. A policy runs on the session's authority for what a scene emitted in a
   * confirmed tick, and answers with `Message.authority`, which enters the next frame and is recorded with it.
   */
  readonly policies?: readonly Policy.Authority<E, R>[]
  /** Mounted above the root, which is how `Input.Bindings` is in scope without being wired. */
  readonly above?: readonly { readonly scene: Record_; readonly props?: Readonly<Record<string, unknown>> }[]
  /** What the host measures of the elements its panels fill, by node path. */
  readonly measured?: ProgramOptions["measured"]
}

/** What one host tick committed: the local tree at the empty path, and each session at the path of its node. */
export type Commits = ReadonlyMap<string, State>

export interface Shell<E = never, R = never> {
  /** The last local commit. */
  readonly state: State
  /**
   * Every node of the tree, local and simulated, as its view sees it. Pass the commits of an earlier tick, the local
   * tree at the empty path and each session at the path of its node, to see that tick instead. One commit of a session
   * is kept per tick, so its two states are one there. Nobody keeps the input, so the controls read as released.
   */
  readonly snapshots: (past?: Commits) => ReadonlyMap<string, Snapshot>
  /**
   * Every node of one commit of the local tree, with the logic, props and place each one derives from it. A tool
   * reads a retained commit this way; the tree itself reads `state`.
   */
  readonly nodes: (state: State) => readonly Live[]
  /** The root of the tree, for a host that mounts one component. Pass `snapshots()` to read it from those. */
  readonly root: (all?: ReadonlyMap<string, Snapshot>) => Snapshot
  /** One host tick from the raw frame of each seat. */
  readonly tick: (raw: Readonly<Record<string, Frame>>) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Deliver what a view raised. An inert view is ignored, as a capture of everything makes it. */
  readonly raise: (raised: Raised) => void
  /**
   * Watch every tick of the local tree. `open` is asked once before each host tick and answers with the probe for
   * it. The sessions below are watched through `Running.watch`, one by one, because each has a clock of its own.
   * Only one tool may watch a tree at a time.
   */
  readonly watch: (open: (() => Probe | undefined) | undefined) => void
  /** The sessions behind the tree, by the path of the node that selected them. */
  readonly sessions: ReadonlyMap<string, Running<E, R>>
  /** How each session stands with its room, by the path of the node that selected it. */
  readonly links: ReadonlyMap<string, Link>
  readonly seats: readonly Seat[]
}

/**
 * Open a local tree on a root screen. Construction is synchronous: a local scene that loads data receives it as
 * props, and only `tick` is an Effect, because a handler of a local scene may start one. Every session the tree opens
 * finds its physics solver in `services`, whatever program ticks the tree.
 */
export function shell<E = never, R = never>(
  screen: AnyScreen, services: Context.Context<never>, options: Options<E, R> = {}
): Shell<E, R> {
  const record = recordOf(screen.logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.local")
  const {
    seats: count = 1, seed = 1, dt, record: keep = false, globals = [], policies = [], above = [], measured
  } = options
  const seats = seatIds(count)
  /** Every station of this machine, for a node that no session narrows to its own. */
  const stations: readonly Seat[] = seats.map((player, seat) => Object.freeze({ seat, player }))
  const sessions = new Map<string, Running<E, R>>()
  /** The online sessions, which are driven through their link instead of ticked alone. */
  const clients = new Map<string, Client<E, R>>()
  /**
   * The replicated sessions. Nothing here runs their simulation: each one holds the newest projection its member was
   * given, and the frames of this machine travel to the authority that made it.
   */
  const replicas = new Map<string, {
    readonly scene: Record_
    readonly peer: Peer<unknown, unknown, unknown>
    /**
     * The view of this tick. Packets arrive between ticks, so a tick takes the newest once: a frame then never sees
     * the view change under it, and a tick without news holds still instead of moving again.
     */
    view: ReturnType<Peer<unknown, unknown, unknown>["latest"]>
  }>()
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
  const joining: { readonly path: string; readonly mounted: number; readonly child: Selected }[] = []
  /** What each session node of the newest commit asks for. A running session follows the parts that stay live. */
  const plans = new Map<string, Selected["session"]>()
  const given = new Map<string, Input>()
  /** Which station of this machine speaks for the roster member an online session was given. */
  const talking = new Map<string, number>()
  const pending = new Map<string, Note[]>()
  /** One command owner per live local node: its ticket lanes and its feeds, stopped when that life ends. */
  const owners = new Map<string, {
    readonly mounted: number
    readonly owner: Command.Owner<Reply>
    readonly scope: Scope.Closeable
    readonly feeds: Map<string, { readonly key: string; readonly stream: Stream.Stream<Reply> }>
  }>()

  // The host's own root holds whatever it mounts above the application, and the application itself.
  const where = above.length === 0 ? record.name : `Host/${record.name}`
  const top: Record_ = above.length === 0 ? record : Object.freeze({
    name: "Host",
    owner: "shared" as const,
    children: () => [...above, { scene: record, name: "root", view: screen }]
  })

  const game = program(top, {
    services,
    tier: "local",
    globals,
    ...(dt !== undefined && { dt }),
    ...(above.length === 0 && { view: screen }),
    checkpointOf: path => sessions.get(path)?.checkpoint(),
    linkAt: path => links.get(path),
    ...(measured && { measured }),
    replaces,
    inside: newest
  })

  /** The nodes of one commit of a session. A host tick asks for each commit several times. */
  const grafts = new WeakMap<State, readonly Foreign[]>()
  function nodesOf(running: Running<E, R>, at: State): readonly Foreign[] {
    const known = grafts.get(at)
    if (known) return known
    const made = running.program.nodes(at).map(live => foreign(live, at.tick))
    grafts.set(at, made)
    return made
  }

  /** The nodes of one commit of a session by path. A view that is drawn looks one up for each read. */
  const pathed = new WeakMap<readonly Foreign[], ReadonlyMap<string, Foreign>>()
  function byPath(nodes: readonly Foreign[]): ReadonlyMap<string, Foreign> {
    const known = pathed.get(nodes)
    if (known) return known
    const made = new Map(nodes.map(node => [node.within, node]))
    pathed.set(nodes, made)
    return made
  }

  /** What a session node shows of its session now. */
  function newest(path: string): Inside | undefined {
    return shows(path, sessions.get(path))
  }

  /** What a session node shows of its session, at the two commits given for it. */
  function shows(path: string, at: Pick<Running, "confirmed" | "state"> | undefined): Inside | undefined {
    const shown = replicas.get(path)
    // A projection is one node: the scene the view declared, with the newest view received as its model.
    if (shown) {
      return {
        nodes: [shownNode(path, shown.scene, shown.view)],
        roster: [],
        seats: shown.peer.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: shown.peer.player }]
      } satisfies Inside
    }
    const running = sessions.get(path)
    if (!running || !at) return undefined
    // One machine plays one member of a room, so the views inside an online session see that station alone, and a
    // spectator none at all.
    const client = clients.get(path)
    const seats = client === undefined ? undefined
      : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: client.player }]
    return {
      nodes: nodesOf(running, at.confirmed),
      ...(at.state !== at.confirmed && { predicted: nodesOf(running, at.state) }),
      roster: at.confirmed.roster,
      ...(seats !== undefined && { seats })
    } satisfies Inside
  }

  let state = game.start(seats, seed)
  /** What the last tick showed. */
  let latest: Shown = { local: new Map(), sessions: new Map() }
  /**
   * What the tick before it showed, which is where a renderer view interpolates from. It is kept as it was drawn: a
   * rollback that replaces those ticks changes nothing here, so a correction starts from what the player saw. A session
   * that ran no tick shows the same commit twice and stands still.
   */
  let earlier = latest
  let last: Input = { roster: seats, frames: {} }
  let watching: (() => Probe | undefined) | undefined
  reconcile()

  /** What views and handlers pressed since the last tick, by seat. */
  const pressed = new Map<string, Pressable[]>()
  const press = (seat: string, input: Pressable) => void pressed.set(seat, [...pressed.get(seat) ?? [], input])

  /**
   * The seat a view speaks for: the one that plays the owner of its scene, else the one that opened it, else the first
   * one in the session around it. Nobody at this machine speaks for a rival's scene.
   */
  function speaker({ owner, seats: here = stations, node: { opener } }: Live): string | undefined {
    if (owner === null) return opener ?? seats[here[0]?.seat ?? 0]
    const station = here.find(({ player }) => player === owner)
    return station && seats[station.seat]
  }

  const queue = (seat: string) => {
    const found = pending.get(seat)
    if (found) return found
    const made: Note[] = []
    pending.set(seat, made)
    return made
  }

  /** Drop what waits for a scene from whatever ran under this key before: a stopped feed or a replaced request. */
  function forget(path: string, now: Source) {
    const older = ({ to, source }: Note) =>
      to === path && source !== undefined && source !== now && sameSource(source, now)
    for (const [seat, notes] of pending) pending.set(seat, notes.filter(note => !older(note)))
  }

  /** Forget one life of a session node and queue the scope its link lives in for closing. */
  function release(path: string) {
    life.delete(path)
    sessions.delete(path)
    clients.delete(path)
    replicas.delete(path)
    talking.delete(path)
    links.delete(path)
    // Each room is a path of its own, so what is kept of a match that is over would pile up, one entry for each.
    given.delete(path)
    const scope = scopes.get(path)
    if (scope === undefined) return
    scopes.delete(path)
    closing.push(scope)
  }

  /** Open a session for every session node the commit selected, and close the ones it dropped. */
  function reconcile() {
    plans.clear()
    const wanted = new Map<string, number>()
    const nodes = game.nodes(state)
    for (const live of nodes) {
      if (live.session === undefined) continue
      const { path, mounted } = live.node
      wanted.set(path, mounted)
      const child = live.session as Selected
      plans.set(path, child.session)
      // Another life of the same path is another session: the old one goes before the new one opens.
      if (life.get(path) === mounted) {
        // `frozen` is a live part of a plan. A tree stops the clock of its own game, and asks the room of a match that
        // others share to pause it for everybody.
        const running = sessions.get(path)
        if (running?.plan.mode === "local") running.freeze(child.session.frozen)
        else (clients.get(path) ?? replicas.get(path)?.peer)?.freeze(child.session.frozen)
        continue
      }
      release(path)
      life.set(path, mounted)
      if (child.session.mode !== "local") {
        // The room answers out of tick, so the session's subtree stays unmounted until it does.
        links.set(path, { room: child.session.room ?? null, status: "connecting", member: null })
        joining.push({ path, mounted, child })
        continue
      }
      // A checkpoint the plan names may not belong to this logic. That leaves the subtree unmounted and says why,
      // instead of taking down the tree that offered to resume it.
      try {
        sessions.set(path, open<E, R>(child, services, {
          record: keep, ...(dt !== undefined && { dt }), ...(policies.length > 0 && { policies })
        }))
      } catch (cause) {
        links.set(path, { room: null, status: "rejected", member: null, reason: cause instanceof Error ? cause.message : String(cause) })
        continue
      }
      links.set(path, { room: null, status: "live", member: seats[0] ?? null })
    }
    for (const [path, mounted] of [...life]) {
      if (wanted.get(path) !== mounted) release(path)
    }
    latest = {
      // A session node stands for the root of its simulation, which has the same path and is read in its place.
      local: new Map(nodes.flatMap(live =>
        live.remote === undefined && live.session === undefined ? [[live.node.path, live] as const] : [])),
      sessions: new Map([...sessions.keys(), ...replicas.keys()].map(path => [path, newest(path)!]))
    }
  }

  /** Copy the pause of a match to its link, which is where the views read it. */
  function tell(path: string, paused: Paused | undefined) {
    const { paused: told, ...link } = links.get(path)!
    if (paused !== told) links.set(path, { ...link, ...(paused && { paused }) })
  }

  /** Mark a link as ended and take its session out of the tree, which unmounts the subtree below it. */
  function ended(path: string, status: "lost" | "desynced", reason: string) {
    const link = links.get(path)
    if (link) links.set(path, { room: link.room, status, member: link.member, reason })
    sessions.delete(path)
    clients.delete(path)
    replicas.delete(path)
    talking.delete(path)
    // The node keeps its life, so nothing retries by itself, but the room hears that this peer has gone.
    const scope = scopes.get(path)
    if (scope === undefined) return
    scopes.delete(path)
    closing.push(scope)
  }

  /** One node of a projection: the scene a view declared, filled by the link instead of by a tick. */
  function shownNode(path: string, scene: Record_, model: { readonly tick: number }): Foreign {
    return {
      // The session node's own life, so a projection that arrives every tick does not remount the node every tick.
      node: { path: scene.name, key: null, mounted: life.get(path) ?? 1, opener: null, model, timers: [], random: 0 },
      scene,
      props: {},
      owner: null,
      tick: model.tick,
      within: scene.name,
      under: undefined
    }
  }

  /** Ask the room for a link, then show the projection it sends. A replicated peer never runs the simulation. */
  function joinReplica(path: string, mounted: number, child: Selected) {
    return Effect.gen(function*() {
      const scene = recordOf(child.logic)
      const contract = shownBy(child.logic)
      if (!scene || !contract) return yield* Effect.fail(new TypeError("Expected a scene of Replica.define"))
      const transport = yield* Transport
      const room = child.session.room ?? ""
      // A replicated child says how many stations of this machine want to play, and none of them is a spectator.
      const given = yield* transport.join(room, asked(child, child.session.seats))
      const peer = yield* receive(contract, given.connection, {
        match: room,
        player: given.member,
        signature: given.signature ?? "",
        ...(child.session.lead !== undefined && { lead: child.session.lead }),
        ...(dt !== undefined && { dt })
      })
      // The node may have been deselected while the room answered. That join belongs to a life that is over.
      if (life.get(path) !== mounted) return
      replicas.set(path, { scene, peer, view: peer.latest() })
      talking.set(path, given.seat ?? 0)
      links.set(path, { room, status: "live", member: given.member })
      yield* peer.run
    })
  }

  /** Ask the room for a link, then run the match on it. One life asks once; losing the link does not retry. */
  function joinRoom(path: string, mounted: number, child: Selected) {
    return Effect.gen(function*() {
      if (child.session.mode === "replica") return yield* joinReplica(path, mounted, child)
      const transport = yield* Transport
      const room = child.session.room ?? ""
      const given = yield* transport.join(room, asked(child, count))
      const client = yield* joinMatch<E, R>(child.logic, given.connection, {
        match: room,
        player: given.member,
        signature: given.signature ?? "",
        ...(given.maxPlayers !== undefined && { maxPlayers: given.maxPlayers }),
        ...(given.maxPrediction !== undefined && { maxPrediction: given.maxPrediction }),
        record: keep,
        ...(dt !== undefined && { dt }),
        ...(policies.length > 0 && { policies })
        // The tick's scope holds the link. The rest of the match is given what the tree was opened with.
      }).pipe(Scope.provide(yield* Effect.scope), Effect.provideContext(services))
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

  /** What one session is sent of one seat's raw frame: the local pass, then what the plan of the session makes of it. */
  function passed(input: Input, path: string, seat: string): Frame {
    const frame = withoutPrivate(game.pass(state, input, path, seat), path)
    const mapping = plans.get(path)?.input
    return mapping ? mapping["~arcadekit/Mapping"](frame, seats.indexOf(seat)) : frame
  }

  /**
   * A frame without the choices no scene behind this session lists. A choice holds what a player picked or typed, so
   * one only a local scene hears never leaves this machine.
   */
  function withoutPrivate(frame: Frame, path: string): Frame {
    const actions = Object.entries(frame.actions)
    if (!actions.some(([, entry]) => isChosen(entry))) return frame
    // The frame is for the ticks the session predicts, so the scenes it predicts say who is there to hear a choice.
    const { nodes = [], predicted = nodes } = newest(path) ?? {}
    const listed = new Set(predicted.flatMap(({ scene }) => scene.input ?? []))
    return {
      ...frame, actions: Object.fromEntries(actions.filter(([action, entry]) => !isChosen(entry) || listed.has(action)))
    }
  }

  /** What a tick fails with when something of the game threw in it. */
  const failed = (cause: unknown) =>
    cause instanceof TickFailed ? cause : new TickFailed({ tick: state.tick + 1, cause })

  function tick(sampled: Readonly<Record<string, Frame>>) {
    return Effect.gen(function*() {
      // A click joins the raw frame before it is routed, so a capture holds for it as it does for a key.
      const raw = pressed.size === 0 ? sampled : Object.fromEntries(seats.map(seat =>
        [seat, raise(sampled[seat] ?? neutral, ...pressed.get(seat) ?? [])]))
      pressed.clear()
      const input: Input = { roster: seats, frames: raw }
      const parts = new Map<string, Readonly<Record<string, Frame>>>()
      try {
        for (const path of [...sessions.keys(), ...replicas.keys()]) {
          parts.set(path, Object.fromEntries(seats.map(seat => [seat, passed(input, path, seat)])))
        }
      } catch (cause) {
        return yield* Effect.fail(failed(cause))
      }
      const confirmed: Fact[] = []
      earlier = latest
      for (const [path, running] of sessions) {
        given.set(path, { roster: running.state.roster, frames: parts.get(path) ?? {} })
        const client = clients.get(path)
        if (client === undefined) yield* running.tick(parts.get(path) ?? {}, yield* Effect.scope)
        else {
          // An online session speaks for one station of this machine, the one the room gave a roster member.
          const seat = seats[talking.get(path) ?? 0] ?? seats[0]!
          const outcome = yield* Effect.exit(client.advance(parts.get(path)?.[seat] ?? neutral))
          if (Exit.isFailure(outcome)) {
            const error = Cause.squash(outcome.cause) as { readonly _tag?: string }
            // What the session confirmed before it broke has happened, so the tree hears it before it goes.
            confirmed.push(...running.drain())
            ended(path, error?._tag === "Desync" ? "desynced" : "lost", String(error))
            continue
          }
          tell(path, client.paused)
        }
        confirmed.push(...running.drain())
      }
      for (const [path, shown] of replicas) {
        // The station the room gave a member is the one that speaks, as it is for an online session.
        const seat = seats[talking.get(path) ?? 0] ?? seats[0]!
        shown.view = shown.peer.latest()
        const outcome = yield* Effect.exit(shown.peer.send(parts.get(path)?.[seat] ?? neutral))
        if (Exit.isFailure(outcome)) ended(path, "lost", String(Cause.squash(outcome.cause)))
        else tell(path, shown.peer.paused)
      }
      const started: { readonly seat: string; readonly node: Node; readonly effect: unknown }[] = []
      const feeds: { readonly seat: string; readonly node: Node; readonly key: string; readonly stream: unknown }[] = []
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
      const seen = watching?.()
      try {
        state = game.tick(state, last, {
          ...seen,
          ran: (path, effect, seat) => started.push({ node: nodes.get(path)!, effect, seat }),
          pressed: (input, seat) => press(seat, input),
          watched: (path, key, stream, seat) => feeds.push({ node: nodes.get(path)!, key, stream, seat })
        })
      } catch (cause) {
        return yield* Effect.fail(failed(cause))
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
        const run = (joinRoom(next.path, next.mounted, next.child) as Effect.Effect<void, never, Scope.Scope | R>)
          .pipe(Scope.provide(scope))
        yield* Effect.forkIn(run, scope)
      }
      // A scene that is gone keeps no command lane and no feed: its owner stops with it.
      yield* retire()
      // An Effect runs outside the tick. Its result comes back as a message in a later frame of the seat it ran for.
      // The scene may be gone by then. Another life of the same path never hears it.
      for (const { node, effect, seat } of started) {
        if (effect instanceof Command.Request) {
          const owner = yield* owned(node)
          const source: Source = { kind: "request", key: effect.schedule.key }
          // The ticket's schedule is this scene's own, so `Command.latest` replaces its own earlier run and no other's.
          yield* owner.run(Command.map((result: unknown) => ({ result, seat, source }))(
            effect as Command.Request<unknown, never, never>
          )).pipe(Effect.catch(error => Effect.logWarning(`A command of ${node.path} did not start`, error)))
          // The request it replaced ran on until here, so it may have answered while this tick closed a link.
          if (replaces(effect) !== undefined) forget(node.path, source)
          continue
        }
        const { path, mounted } = node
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
      // A feed lives under its key until the scene replaces it, cancels it or unmounts.
      for (const { node, key, stream, seat } of feeds) {
        const live = owners.get(node.path)
        if (stream === null && live === undefined) continue
        // The owner keeps a key that already runs, so a scene may watch unconditionally for the length of its
        // life. Skipping here only saves rebuilding the list of feeds on every tick.
        if (stream !== null && live?.feeds.has(key) === true) continue
        const owner = yield* owned(node)
        const held = owners.get(node.path)!.feeds
        if (stream === null) held.delete(key)
        else {
          const source: Source = { kind: "feed", key }
          held.set(key, {
            key, stream: Stream.map(stream as Stream.Stream<unknown>, result => ({ result, seat, source }))
          })
        }
        yield* Effect.ignore(owner.subscriptions([...held.values()]))
        // The feed ran on until here, so it may have spoken while this tick closed a link.
        if (stream === null) forget(node.path, { kind: "feed", key })
      }
    })
  }

  /** The command owner of one node, opened the first time that node runs a ticket or watches a feed. */
  function owned(node: Node) {
    return Effect.gen(function*() {
      const found = owners.get(node.path)
      if (found !== undefined && found.mounted === node.mounted) return found.owner
      if (found !== undefined) yield* Scope.close(found.scope, Exit.void)
      const { path, mounted } = node
      // Its own scope, so that a scene that ends leaves nothing behind in the scope of a host that runs for hours.
      const scope = yield* Scope.fork(yield* Effect.scope)
      const owner = yield* Command.open<Reply>(({ result, seat, source }) => {
        const tag = (result as { readonly _tag?: string } | null)?._tag
        if (typeof tag !== "string") return
        if (state.nodes.some(node => node.path === path && node.mounted === mounted)) {
          queue(seat).push({ to: path, tag, body: result, source })
        }
      }, { onDefect: cause => console.error(`A command of ${path} failed`, cause) }).pipe(Scope.provide(scope))
      owners.set(path, { mounted, owner, scope, feeds: new Map() })
      return owner
    })
  }

  /** Stop the owner of every node that this commit dropped or mounted anew. */
  function retire() {
    const alive = new Map(state.nodes.map(node => [node.path, node.mounted]))
    return Effect.forEach(
      [...owners].filter(([path, held]) => alive.get(path) !== held.mounted),
      ([path, held]) => Effect.andThen(Effect.sync(() => owners.delete(path)), Scope.close(held.scope, Exit.void)),
      { discard: true }
    )
  }

  /** What `$.input` holds at a node of a session, through that session's own routing of the frames it was given. */
  function reading(at: string, within: string): Readonly<Record<string, number>> {
    const running = sessions.get(at)
    const input = given.get(at)
    return running && input ? running.program.reading(running.state, input, within) : {}
  }

  /** Every node of the tree as its view sees it: the committed models, the reads, and what each view may draw. */
  function taken(past?: Commits): readonly Taken[] {
    const shown = past?.get("") ?? state
    const input = past === undefined ? last : { roster: seats, frames: {} }
    // One commit of a session is kept per tick, so in an earlier tick what is confirmed and what is predicted are one.
    const show = past === undefined ? newest : (path: string) => {
      const kept = past.get(path)
      return shows(path, kept && { confirmed: kept, state: kept })
    }
    const { order, confirmed: behind } = foresee(game.nodes(shown, undefined, past && show), show)
    const here = order.filter(live => live.remote === undefined)
    const { hears, modal } = route(here, shown.spent, input, globals)
    const read = (target: Live) => sharing(target, target.node.model)
    const paths = new Map(order.map(live => [live, live.node.path]))
    const before = earlier
    /** A node as the tick before this one showed it, in one of its two states. One mounted since then was not there. */
    const stood = (predicted: boolean, { node, remote }: Live) => {
      if (past !== undefined) return undefined
      const seen = remote && before.sessions.get(remote.at)
      const found = remote === undefined ? before.local.get(node.path)
        : seen && byPath(predicted && seen.predicted || seen.nodes).get(remote.within)
      return found?.node.mounted === node.mounted ? found : undefined
    }
    /** What a scene shared then. */
    const was = (predicted: boolean) => (target: Live) => {
      const found = stood(predicted, target)
      return found && sharing({ scene: target.scene, props: found.props, parts: found.parts }, found.node.model)
    }
    return order.flatMap((live): Taken[] => {
      if (live.session !== undefined) return [] // A session stands for the simulation grafted onto it.
      // A session's stand-in holds the slot and the place; the simulation's root is what the view draws there.
      const stands = live.parent?.session !== undefined ? live.parent : undefined
      const up = stands ? stands.parent : live.parent
      const slot = stands ? stands.slot : live.slot
      const predicted = readsOf(() => live, read, was(true))
      const confirmed = readsOf(() => behind.from(live), read, was(false))
      const previous = stood(true, live)
      const agreed = live.remote && behind.find(live), agreedBefore = agreed && stood(false, agreed)
      return [{
        path: live.node.path,
        name: live.scene.name,
        key: live.node.key,
        mounted: live.node.mounted,
        tick: live.remote?.tick ?? shown.tick,
        model: live.node.model,
        ...(previous && { previous: previous.node.model, previousParts: previous.parts }),
        ...(live.parts !== undefined && { parts: live.parts }),
        ...(live.node.world !== undefined && { world: live.node.world }),
        props: live.props,
        seats: (live.seats ?? stations) as Taken["seats"],
        inert: modal !== undefined && !inside(live, modal),
        // A simulation routes its own pass, so a node inside a session reads what that session gave it.
        input: live.remote === undefined
          ? Object.fromEntries((live.scene.input ?? []).map(action => [action, strongest(hears, input, live, action)]))
          : past !== undefined ? {} : reading(live.remote.at, live.remote.within),
        links: new Map(live.children.flatMap(child =>
          child.session !== undefined && child.slot !== undefined && links.has(child.node.path)
            ? [[child.slot, links.get(child.node.path)!] as const]
            : [])),
        ...(live.remote === undefined
          ? { ...confirmed, predicted }
          : {
            ...predicted,
            confirmed: {
              ...confirmed, model: agreed?.node.model, parts: agreed?.parts,
              ...(agreedBefore && { previous: agreedBefore.node.model, previousParts: agreedBefore.parts })
            }
          }),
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
    seats: stations,
    watch(open) {
      if (open !== undefined && watching !== undefined) throw new Error("A tool already watches this tree")
      watching = open
    },
    snapshots: past => snapshots(taken(past)),
    nodes: state => game.nodes(state),
    root(all = snapshots(taken())) {
      // The application's own root, not the host's: a view asks for the slots its logic selected.
      return all.get(where)!
    },
    tick,
    raise({ path, message, seat }) {
      const { order } = foresee(game.nodes(state), newest)
      const live = order.find(it => it.node.path === path && it.session === undefined)
      if (!live) return
      const here = order.filter(it => it.remote === undefined)
      const { modal } = route(here, state.spent, last, globals)
      // A capture of everything makes the views outside it inert. A local node with no view is the host's, not a view's.
      const viewed = live.view !== undefined || live.remote !== undefined
      if (viewed && modal !== undefined && !inside(live, modal)) return
      const input = pressable(message)
      if (input === undefined && live.remote !== undefined) {
        throw new TypeError(`A view of ${live.scene.name} raises input, not messages: the scene is in a simulation`)
      }
      const who = seat === undefined ? speaker(live) : seats[seat]
      if (who === undefined) return
      if (input !== undefined) return press(who, input)
      const { _tag: tag } = message as { readonly _tag: string }
      queue(who).push({ to: path, tag, body: message })
    }
  }
}

/** One simulation node as the local tree sees it. */
const foreign = (live: Live & { readonly node: Node }, tick: number): Foreign => ({
  node: live.node,
  scene: live.scene,
  props: live.props,
  owner: live.owner,
  tick,
  within: live.node.path,
  under: live.parent?.node.path,
  ...(live.slot !== undefined && { slot: live.slot }),
  ...(live.parts !== undefined && { parts: live.parts })
})

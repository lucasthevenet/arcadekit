/**
 * The page of one machine: a tree of nodes that belongs to it alone, and the sessions that nodes of it hold.
 *
 * One beat samples the devices, routes the raw frames over the tree, advances every session with what is left, and then
 * runs the nodes on what those sessions announced. So a page hears an announcement in the beat that confirmed it, and
 * acts only on what no rollback takes back.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Fiber from "effect/Fiber"
import * as Scheduler from "effect/Scheduler"
import type * as Scope from "effect/Scope"
import type { Action, LevelOf } from "../../input/actions.js"
import { type Act, type Frame, neutral, raise } from "../../input/frame.js"
import type { Every } from "../../input/rebinding.js"
import type { Hold } from "../../input/sampler.js"
import { Id as PlayerId } from "../../Player.js"
import type * as Policy from "../../Policy.js"
import { TickFailed } from "../errors.js"
import { isPress, isTold, level, momentOf } from "../input.js"
import type { Placed } from "../kernel/players.js"
import type { Seat, SystemClock } from "../kernel/records.js"
import { placeOf } from "../node/look.js"
import { steered } from "../node/maps.js"
import { inside, route } from "../node/routing.js"
import { acting } from "../said.js"
import { contextOf, type Kind, type Live, pathOf, type Start, Tree, View, within } from "../node/tree.js"
import { clockOf, join, type Watchers } from "../watchers.js"
import { raiseAt } from "./acted.js"
import { Attention, type Presence } from "./attention.js"
import { Cursors } from "./cursors.js"
import { Followers } from "./follow.js"
import { type Caused, Hands } from "./hands.js"
import { Holding, type Holds } from "./holding.js"
import type { Host } from "./host.js"
import { type Driven, held, Matches, type MatchHost, type Opened, type Shown } from "./match.js"
import { leave, pagedOf } from "./paged.js"
import { Pointing } from "./pointing.js"
import type { Raised } from "./screen.js"
import { seatOf } from "./seats.js"
import { places } from "./standing.js"
import type { Commits, Frame as Drawn, Spot } from "./views.js"

export interface Options<E = never, R = never> {
  /** Stations on this machine. Station n plays slot n of a session. */
  readonly seats?: number
  /** Seconds one beat stands for. */
  readonly dt?: number
  /** Record every session. */
  readonly record?: boolean
  /**
   * Policies of every session this page opens. A policy runs on the session's authority for what the game announced in a
   * confirmed tick, and answers with `Message.authority`, which enters the next frame and is recorded with it.
   */
  readonly policies?: readonly Policy.Authority<E, R>[]
}

const nobody: readonly never[] = Object.freeze([])
/** The player that a click on a node of the page is of: the seat whose branch it is in, or else the first one. */
const whose = (node: Live) => seatOf(node)?.toString()

interface Given<E, R> extends Options<E, R> {
  readonly globals: ReadonlySet<string>
  /** Hold an action for a player, in the frames that the next beats get. */
  readonly hold: (player: string, action: Holds["action"], value: LevelOf<Action>, time?: number) => Hold
  /** Where the page is for its player. Without it, it has the focus. */
  readonly presence?: () => Presence
}

export interface Page<E = never, R = never> {
  readonly tree: Tree
  /** The node the program gave, below the one that holds the bindings. */
  readonly root: Live
  readonly bindings: Every
  /** What the players do with the controls. */
  readonly hands: Hands
  /** What they hold with an element or a control. */
  readonly holding: Holding
  /** Where they point. */
  readonly pointing: Pointing
  /** Whether they are there. */
  readonly attention: Attention
  /** The cursors of its menus. */
  readonly cursors: Cursors
  readonly tick: number
  readonly seats: readonly Seat<PlayerId>[]
  readonly sessions: ReadonlyMap<string, Driven<E, R>>
  /** Ask the root something, as of the last beat. */
  readonly read: <A>(what: (root: never) => A | Effect.Effect<A, never, any>) => A
  /** One beat from the raw frame of each station. `end` is when it ends, as a time of the devices. */
  readonly beat: (raw: Readonly<Record<string, Frame>>, end?: number) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Do something for a player of this machine, the first one by default. The next beat hears it, unless a node holds it back. */
  readonly act: (one: Act, player?: string) => void
  /** Do what a view asked for, unless something in front of that view holds everything back. `time` is that of the event. */
  readonly raise: (raised: Raised, time?: number) => void
  /** What the nodes do before each displayed frame, this many seconds after the last one. */
  readonly display: (seconds: number) => void
  /** Draw or show something for this moment, a time of the devices. */
  readonly showing: <A>(time: number | undefined, show: () => A) => A
  /** The page and all its sessions, for the views. */
  readonly frame: (past?: Commits) => Drawn
  /**
   * Watch the next beats of the page itself, until the function it returns is called. A session has watchers of its own,
   * because it has a clock of its own.
   */
  readonly watch: (timer: () => SystemClock | undefined) => () => void
  readonly close: Effect.Effect<void>
}

export function page<E = never, R = never>(
  kind: Kind, props: unknown, services: Context.Context<never>, options: Given<E, R>
): Page<E, R> {
  const { seats: count = 1, dt = 1 / 60, globals } = options
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Expected at least one seat")
  const players = Array.from({ length: count }, (_, seat) => PlayerId.make(String(seat)))
  const stations: readonly Seat<PlayerId>[] = players.map((player, seat) => Object.freeze({ seat, player }))
  const seated: readonly Placed[] = stations.map(({ seat, player }) => Object.freeze({ id: player, slot: seat, here: true }))
  /** What nodes and views did for each player since the last beat. */
  const acted = new Map<string, { readonly act: Act; readonly time: number | undefined }[]>()
  const caused: Caused = { time: undefined, at: ago => ending === undefined ? undefined : ending - ago * 1000 * dt }
  /** When this beat ends, as a time of the devices. */
  let ending: number | undefined
  /** The moment of the frame that is drawn. */
  let shown: number | undefined
  const waiting: (() => void)[] = []
  /** What has to be over before the next beat ends: the fibers and the links of nodes that are gone. */
  const closing: Effect.Effect<unknown>[] = []
  let tick = 0
  const watchers: Watchers<() => SystemClock | undefined> = new Map()
  /** Why something a view asked for went wrong. The next beat fails with it. */
  let broken: { readonly cause: unknown } | undefined
  let last: Readonly<Record<string, Frame>> = {}

  const act = (one: Act, player: string = players[0]!) => {
    if (!players.includes(player as PlayerId)) throw new TypeError(`No player ${player} sits at this machine`)
    acted.set(player, [...acted.get(player) ?? [], { act: one, time: caused.time }])
  }

  /** Do what an event of a device asks for. */
  function during(time: number | undefined, run: () => void) {
    caused.time = time
    try {
      run()
    } finally {
      caused.time = undefined
    }
  }

  const isMade = ({ shape, parent }: Live): boolean => shape !== undefined && (!parent || isMade(parent))
  /** A node's own context, with the time and the scheduler of the program instead of those of a beat. */
  const outside = (node: Live) => Context.mergeAll(
    contextOf(node) as Context.Context<any>,
    Context.make(Scheduler.Scheduler, Context.getOrElse(services, Scheduler.Scheduler as never, () => new Scheduler.MixedScheduler())),
    Context.make(Scheduler.PreventSchedulerYield, false)
  )

  function fork(node: Live, effect: Effect.Effect<unknown, unknown, any>) {
    let stopped = false, end = () => {}
    // It starts once the page is whole again, because it may look at anything.
    waiting.push(() => {
      // What could not be made starts nothing, and neither does what is in it. The page fails, and says why.
      if (node.freed || stopped || !isMade(node)) return
      const fiber = Effect.runForkWith(outside(node) as Context.Context<any>)(Effect.scoped(effect).pipe(
        Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.void
          : Effect.logError(`What ${pathOf(node)} started has failed`, cause))
      ))
      // It hears of its end at once, so it says nothing more. The next beat only waits until it has let go of everything.
      const stop = () => {
        fiber.interruptUnsafe()
        closing.push(Fiber.await(fiber))
      }
      end = stop
      node.undo.push(stop)
      fiber.addObserver(() => {
        const at = node.undo.indexOf(stop)
        if (at >= 0) node.undo.splice(at, 1)
        end = () => {}
      })
    })
    if (!tree.busy) settled()
    return () => {
      stopped = true
      end()
    }
  }

  function settled() {
    for (let next = waiting.shift(); next; next = waiting.shift()) next()
  }

  const matches = new Matches<E, R>()
  const host: MatchHost<E, R> = {
    dt, policies: options.policies ?? [], record: options.record === true, stations, fork, matches,
    closing: effect => void closing.push(effect)
  }
  const followers = new Followers(matches, fork)
  /** The node of a spot on the page, or the one that holds its session, unless something in front holds everything back. */
  const usable = ({ source, node: id }: Spot, by: string = players[0]!): { readonly node: Live; readonly player: string } | undefined => {
    const match = matches.byPath.get(source), node = source === "" ? tree.byId.get(id) : match?.node
    if (!node || node.freed) return undefined
    const { modal } = route(tree, last, tree.spent, globals)
    return modal && !inside(node, modal) ? undefined : { node, player: match ? String(match.speaker(id)) : whose(node) ?? by }
  }
  const holding = new Holding((spot, by) => usable(spot, by)?.player, options.hold)
  const hands = new Hands(() => tree, players[0]!, caused), pointing = new Pointing(), attention = new Attention(options.presence), cursors = new Cursors()
  const open: Host = {
    seats: stations.map(({ seat }) => seat), playing: node => matches.byPath.get(placeOf(node))?.mine ?? nobody,
    fork, act, places, hands, holding, pointing, attention, cursors, parting: leave, settled, follow: followers.add,
    controls: false, screen: undefined, elements: undefined, past: undefined,
    get claim() { return hands.claim },
    moment() {
      const time = caused.time ?? shown ?? (tree.beat && ending) ?? performance.now()
      return { time, since: ending === undefined ? 0 : (time - ending) / 1000 }
    },
    hold: (node, session, live) => held(host, node, session as Opened, live as never)
  }
  const start: Start = { dt, globals, page: open, tick: 0, random: 0 }
  const tree = new Tree(services, start)
  tree.now(tree.mount(kind, "Page", props, undefined))
  const root = tree.root.children[0]!
  const bindings = tree.root.shape!.of as Every

  /** What a session is sent of one station's raw frame: what reaches its node, and of the messages those it accepts. */
  function passed(match: Driven<E, R>, { seat, player }: Seat<PlayerId>, frame: Frame): Frame {
    const open = (action: string) => tree.hears(match.node, player, action)
    const { actions, turned, groups } = frame
    const sent: Frame = {
      actions: Object.fromEntries(Object.entries(actions).filter(([action, entry]) =>
        open(action) && (!isTold(entry) || match.accepts.has(action)))),
      ...(turned && { turned: Object.fromEntries(Object.entries(turned).filter(([action]) => open(action))) }),
      groups: groups.map(group => group.filter(open)).filter(group => group.length > 1)
    }
    return tree.nodes().reduce((sent, node) => node.turns.reduce((sent, turn) => turn.match !== match.node || turn.seat !== seat
      ? sent : steered(sent, turn, change => tree.read(node, () => change)), sent), sent)
  }

  const failed = (cause: unknown) => cause instanceof TickFailed ? cause : new TickFailed({ tick: tick + 1, cause })

  const beat: Page<E, R>["beat"] = (sampled, end) => Effect.gen(function*() {
    if (broken) return yield* Effect.fail(failed(broken.cause))
    // Before the matches are asked whether to stand still, so that one which stops for this does so in this beat.
    try {
      tree.now(attention.begin())
    } catch (cause) {
      return yield* Effect.fail(failed(cause))
    }
    // A click joins the raw frame before it is routed, so what holds a key back holds it back too.
    const raw = Object.fromEntries(players.map(player =>
      [player, (acted.get(player) ?? []).reduce((frame, { act, time }) =>
        time === undefined || end === undefined ? raise(frame, act) : raiseAt(frame, act, (end - time) / (1000 * dt)), sampled[player] ?? neutral)]))
    acted.clear()
    ending = end
    last = raw
    const heard: Effect.Effect<void>[] = []
    try {
      hands.settle()
      holding.settle()
      tree.routing = route(tree, raw, tree.spent, globals)
      for (const match of matches.all()) {
        match.follow()
        match.given = stations.map(station => passed(match, station, raw[station.player]!))
      }
    } catch (cause) {
      return yield* Effect.fail(failed(cause))
    }
    for (const match of matches.all()) heard.push(...yield* match.advance)
    try {
      tree.run({
        tick: tick + 1, players: seated, frames: raw, timer: clockOf(watchers),
        read: frames => ({
          level: (player, action) => level(frames[player]?.actions[action]),
          events: players.flatMap(player => Object.entries(frames[player]!.actions).flatMap(([action, entry]) =>
            isPress(entry) && entry.pressed ? [{ player, action, ...momentOf(entry) }] : []))
        }),
        announce(message) {
          throw new TypeError(`A page announces nothing, and ${message._tag} is for a game. Emit a signal`)
        }
      }, Effect.andThen(followers.beat, Effect.andThen(Effect.forEach(heard, tell => tell, { discard: true }), hands.beat)))
    } catch (cause) {
      return yield* Effect.fail(failed(cause))
    }
    tick++
    pointing.heard()
    yield* closed
  })

  /** Leave nothing behind of what has ended: each fiber and each link is gone when this is done. */
  const closed = Effect.suspend(() => Effect.forEach(closing.splice(0), one => one, { discard: true }))

  return {
    tree, root, bindings, hands, holding, pointing, attention, cursors, seats: stations, sessions: matches.byPath,
    get tick() { return tick },
    read: what => tree.read(root, what as never) as never,
    beat, act,
    raise({ source, node: id, doing }, time) {
      const found = usable({ source, node: id })
      if (!found) return
      const { node, player } = found
      during(time, () => {
        if (!Effect.isEffect(doing)) return act(acting(doing), player)
        if (source !== "") throw new TypeError("A view inside a session can press a button or send a message of the player, and nothing else")
        try {
          tree.now(within(node, () => doing as Effect.Effect<void>))
        } catch (cause) {
          broken ??= { cause }
        }
      })
    },
    display: seconds => tree.now(Effect.forEach(tree.nodes().filter(node => pagedOf(node).frames.length > 0), node =>
      Effect.forEach(pagedOf(node).frames, frame => within(node, () => frame(seconds)), { discard: true }), { discard: true })),
    frame(past) {
      const { modal } = route(tree, last, tree.spent, globals)
      const now = { tick, model: undefined, game: new View<unknown>(tree, tree.image) }
      const sources = new Map<string, Shown>([["", { seats: stations, now, confirmed: now }]])
      for (const [path, match] of matches.byPath) {
        const shown = match.shown(past?.get(path))
        if (shown) sources.set(path, shown)
      }
      // Views compare their props. Two frames of one tick would compare the whole tree, which refers to itself, and that
      // can take longer than anyone waits.
      return Equal.byReferenceUnsafe<Drawn>({
        sources, past, holding,
        inert(source, id) {
          const node = source === "" ? tree.byId.get(id) : matches.byPath.get(source)?.node
          return modal !== undefined && node !== undefined && !inside(node, modal)
        }
      })
    },
    showing(time, show) {
      const before = shown
      shown = time
      try {
        return show()
      } finally {
        shown = before
      }
    },
    watch: timer => join(watchers, timer),
    close: Effect.suspend(() => {
      tree.close()
      return closed
    })
  }
}

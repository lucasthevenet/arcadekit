import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Scope from "effect/Scope"
import type { Unknown } from "../Known.js"
import * as Browser from "../browser/Browser.js"
import type { Size } from "../browser/Renderer.js"
import type { Action, ButtonSource, LevelOf, Pressable, StickSource, Value } from "../input/actions.js"
import type { GamepadState, Receiver } from "../input/Devices.js"
import { type Act, type Frame, type Press, neutral, raise } from "../input/frame.js"
import { given as layers } from "../input/layer.js"
import { above, BindingStore } from "../input/rebinding.js"
import { freeze } from "../internal/data.js"
import type { TickFailed } from "../internal/errors.js"
import { refuse } from "../internal/geometry.js"
import { buttonBit, down as pressing } from "../internal/input.js"
import { jsonOf } from "../internal/json.js"
import { levels } from "../internal/parts.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import { type Args, type Closed, compiledOf, type Game, type InScope, listed, type ServicesOf, type Shape, stepOf } from "../internal/kernel/game.js"
import { filled } from "../internal/kernel/players.js"
import { program } from "../internal/kernel/program.js"
import type { Fact, Input, Note, State } from "../internal/kernel/records.js"
import { stations } from "../internal/kernel/station.js"
import { ask } from "../internal/node/part.js"
import { inside } from "../internal/node/routing.js"
import type { Kind, Live } from "../internal/node/tree.js"
import { lastBeats, type Presence } from "../internal/page/attention.js"
import { type Options as PageOptions, page as open } from "../internal/page/page.js"
import type { Painting, Timing } from "../internal/page/painting.js"
import type { Surfaced } from "../internal/page/surface.js"
import { type Drawable, nameOf, type Offered } from "../internal/page/views.js"
import { said } from "../internal/said.js"
import type { Sent } from "../Message.js"
import type * as Player from "../Player.js"
import { Id as PlayerId } from "../Player.js"
import { compare, type Leak } from "./twins.js"
import { settledOf } from "../ui/UI.js"
import type * as UI from "../ui/UI.js"

/** How a surface is drawn without one: where the display is between two ticks, and how large one with `"fill"` is. */
export interface PaintOptions extends Partial<Timing> {
  readonly size?: Size
}

/** What a surface draws now, for every node of its class, in tree order. */
export type Paint = <N>(view: Surfaced<N, unknown>, options?: PaintOptions) => readonly N[]

/** A control that a test found. */
export interface Found<out E = never, out R = never> extends UI.Settled {
  /**
   * Press it and let go in its middle, as a pointer does, and run the tick that hears it. It dies when something else is
   * on top there, because a player could not do it either.
   */
  readonly tap: Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /**
   * Write this into a field, in place of what is in it, and run the tick that hears it. It taps the field first, as a player
   * does. It dies for anything else.
   */
  readonly type: (text: string) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Press Enter in a field, and run the tick that hears it. */
  readonly enter: Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Turn a wheel over its middle by this many units of the surface, down for `y` above 0. */
  readonly wheel: (by: { readonly x?: number; readonly y?: number }) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
}

/** The controls of a surface, for a test that finds them as a player does: by what they are and what they are called. */
export interface Ui<out E = never, out R = never> {
  /** Every control that is shown now, back to front. */
  readonly all: Effect.Effect<readonly UI.Settled[]>
  /** The one with this role and this name. It dies when there is none, or more than one. */
  readonly find: (role: UI.Settled["role"], name: string) => Effect.Effect<Found<E, R>>
  /** What the control is called that has the focus. */
  readonly focused: Effect.Effect<string | undefined>
}

/** Virtual input plus a read-only look at the game. Time moves only through `tick`. */
export interface Story<out S extends Shape = Shape> {
  /** The last commit. */
  readonly state: State<S["root"], S["model"]>
  /** Ask the root of the game something, as of the last tick. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => A
  readonly tick: (ticks?: number) => void
  /** Hold a control until it is set again. A button is pressed on the first tick and held after it. */
  readonly hold: <const A extends Action>(player: Player.Id, action: A, value: Value<A>) => void
  /** Hold a button for one tick and release it for one. `ago` is how many seconds before the end of the first one it went down. */
  readonly press: (player: Player.Id, input: Pressable, ago?: number) => void
  /** Send a `Message.player` and run the tick that hears it. */
  tell(player: Player.Id, message: S["plays"] & Sent): void
  /** Press a button or send a message in the next tick, without running it, so that several players act at once. */
  raise(player: Player.Id, act: Pressable | (S["plays"] & Sent)): void
  /** Tell the game a `Message.authority` in the next tick, as a policy does. */
  submit(message: S["heard"]): void
  /** The members of every later tick. One who joins gets the lowest slot that is free. */
  readonly roster: (members: readonly Player.Id[]) => void
  /** The link of a player drops from the next tick on. They stay in the match, and nobody is there. */
  readonly drop: (player: Player.Id) => void
  /** A player who dropped is there again from the next tick on. */
  readonly back: (player: Player.Id) => void
  /** What the game announced in every tick so far, in tick order. */
  readonly emitted: readonly Fact[]
  /** The frames of every tick so far, which is what a replay needs. */
  readonly recording: readonly Input[]
  readonly checkpoint: () => string
  readonly restore: (checkpoint: string) => void
}

export interface Settings {
  readonly seed?: number
  /** Members of the first tick, who get their slots in this order. By default two players, or one in a game for one. */
  readonly roster?: readonly Player.Id[]
  /**
   * Keep at least this many players in the match. Nobody is at the controls of those that `roster` does not name, so a bot
   * can play. They are called by the next numbers, such as `"2"` after two players.
   */
  readonly fill?: number
}

/**
 * Run a whole game headless.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Story } from "arcadekit/testing"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const counted = Effect.gen(function*() {
 *   const story = yield* Story.simulate(Node.simulation(Counter))
 *   story.tick(60)
 *   return story.read(counter => counter.ticks)
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function simulate<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, ...options: Args<S, Settings>
): Effect.Effect<Story<S>, never, ServicesOf<Game<S, R>>> {
  return Effect.map(Effect.context<never>(), services =>
    telling(game as Game<Shape, R>, services, (options[0] ?? {}) as Settings & { readonly props?: unknown })) as never
}

/** Something that a player can tell two matches apart by. */
export type { Leak } from "./twins.js"

/** What players do in one of two matches. Time moves by itself. */
export type Hands<S extends Shape = Shape> =
  Pick<Story<S>, "state" | "read" | "hold" | "raise" | "submit" | "roster" | "drop" | "back">

/** Two matches that differ only in what one player may not know. */
export interface Twins<S extends Shape = Shape> extends Settings {
  /** The player who must not notice. */
  readonly blind: Player.Id
  readonly ticks: number
  /** What everybody does before each tick of the first match, counted from 1. */
  readonly one: (hands: Hands<S>, tick: number) => void
  /** The same for the second match. Let something else happen here that `blind` may not know. */
  readonly other: (hands: Hands<S>, tick: number) => void
}

/**
 * Test that a game that hides something gives nothing away. It plays two matches with the same seed, and compares after
 * every tick all that one player may know: the nodes, their props and values, the order they are in, the signals and the
 * messages. It gives the first thing that differs, or nothing.
 *
 * The types say what a rule reads, and not what it writes. So a rule can still copy something hidden to where everybody sees
 * it, and this finds it, as far as the two matches go there.
 *
 * It cannot see a constant that `make` works out and offers. That is no state, so keep what comes from a draw in `Node.state`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Known, Node, Player } from "arcadekit"
 * import { Story } from "arcadekit/testing"
 *
 * const Moves = Input.actions("Moves", { Hide: Input.button() })
 *
 * class Seeker extends Node.Service<Seeker>()("Seeker", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node.state(0, { known: Known.owner })
 *     yield* Node.connect(Input.pressed(Moves.Hide), () => Known.wait(place.update(n => n + 1)))
 *     return { place: place.get }
 *   })
 * }) {}
 * class Garden extends Node.Service<Garden>()("Garden", { make: Player.each("Seekers", Seeker) }) {}
 * const HideAndSeek = Node.simulation(Garden, { input: [Moves], authority: "server" })
 *
 * const [me, them] = [Player.Id.make("0"), Player.Id.make("1")]
 * export const leak = Story.twins(HideAndSeek, {
 *   roster: [me, them], blind: me, ticks: 60,
 *   one: () => {},
 *   other: (hands, tick) => { if (tick === 10) hands.raise(them, Moves.Hide) }
 * }) // undefined, because nobody sees where the other one hides
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function twins<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, options: Args<S, Twins<S>>[0] & {}
): Effect.Effect<Leak | undefined, never, ServicesOf<Game<S, R>>> {
  return Effect.map(Effect.context<never>(), services => {
    const { blind, ticks, one, other, ...settings } = options as unknown as Twins & { readonly props?: unknown }
    const tell = () => telling(game as Game<Shape, R>, services, settings)
    return compare(game as Game<Shape, R>, [tell(), tell()], blind, ticks, [one, other])
  }) as never
}

function telling(
  of: Game<Shape, unknown>, services: Context.Context<never>, { seed, props, roster, fill = 0 }: Settings & { readonly props?: unknown }
): Story {
  const { accepts, players: places } = compiledOf(of), game = program(of, { services, props }), dt = stepOf(of)
  let members = roster ?? [PlayerId.make("0"), PlayerId.make("1")].slice(0, places)
  const away = new Set<string>()
  const players = () => filled(members.map(id => ({ id, here: !away.has(id) })), fill)
  let state = game.start(players(), seed)
  const actions = new Map<string, Map<string, number | Press>>()
  const acted = new Map<string, Act[]>()
  let notes: readonly Note[] = []
  const emitted: Fact[] = []
  const recording: Input[] = []

  const own = (player: string) => actions.get(player) ?? actions.set(player, new Map()).get(player)!
  /** Nobody is at the controls of a player whose link dropped. */
  const frameOf = (player: string): Frame => away.has(player) ? neutral
    : raise({ actions: Object.fromEntries(own(player)), groups: [] }, ...acted.get(player) ?? [])

  return {
    get state() { return state },
    read: what => state.game.read(what as never) as never,
    get emitted() { return emitted },
    get recording() { return recording },
    tick(ticks = 1) {
      if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
      for (let i = 0; i < ticks; i++) {
        const input: Input = {
          players: players(),
          frames: Object.fromEntries(members.map(player => [player, frameOf(player)])),
          ...(notes.length > 0 && { told: notes })
        }
        recording.push(input)
        // Taken before the tick runs, so one that throws leaves nothing behind for the next, as in a session.
        acted.clear()
        notes = []
        const next = game.tick(state, input, { emitted: fact => emitted.push(fact) })
        state = next
        for (const values of actions.values()) {
          for (const [action, value] of values) {
            if (typeof value === "object" && value.pressed) values.set(action, { held: value.held, pressed: false })
            if (typeof value === "object" && !value.held) values.delete(action)
          }
        }
      }
    },
    hold(player, action, value) {
      const values = own(player)
      if (typeof value !== "boolean") {
        for (const [{ id }, level] of levels(action, value as LevelOf<Action>)) {
          if (level === 0) values.delete(id)
          else values.set(id, level)
        }
        return
      }
      if (value === false) values.set(action.id, { held: false, pressed: false })
      else values.set(action.id, pressing(true))
    },
    raise(player, act) {
      if (said in act) listed(of, act)
      acted.set(player, [...acted.get(player) ?? [], act])
    },
    tell(player, message) {
      this.raise(player, message)
      this.tick()
    },
    press(player, input, ago = 0) {
      const values = own(player)
      values.set(input.id, pressing(true, ago / dt))
      this.tick()
      values.set(input.id, { held: false, pressed: false })
      this.tick()
    },
    submit(message) {
      const declared = accepts.get(message._tag)
      if (!declared) throw new TypeError(`${game.name} does not list ${message._tag} in accepts`)
      const body = jsonOf(declared, "ignore").encode(message)
      refuse(message._tag, body)
      notes = [...notes, freeze({ tag: message._tag, body })]
    },
    roster(next) {
      members = next
    },
    drop: player => void away.add(player),
    back: player => void away.delete(player),
    checkpoint: () => save(game, state),
    restore(checkpoint) {
      state = load(game, checkpoint)
    }
  }
}

/** Virtual devices over a whole page. What makes time pass is an Effect, because a node may start one that waits. */
export interface Local<out Root = unknown, E = never, R = never> {
  /** The beats so far. */
  readonly now: number
  readonly tick: (ticks?: number) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Ask the node of the page something. A match it holds is read as a node reads it, through what `Session.add` gave. */
  readonly read: <A>(what: (page: Root) => A | Effect.Effect<A, never, any>) => Effect.Effect<A>
  /**
   * Ask the first node of a class something, on the page or in what a session of it predicts. Nothing, when there is no
   * such node, or when those who sit at the page may not all know it.
   */
  readonly look: <const T extends Drawable, A>(
    type: T, what: (node: Offered<T>) => A | Effect.Effect<A, Unknown, any>
  ) => Effect.Effect<A | undefined>
  /**
   * Hold a control on a seat until it is set again. A button is pressed on the first tick and held after it. An axis
   * that only a wheel drives is turned this far in every tick. It goes through the same routing as hardware.
   */
  readonly hold: <const A extends Action>(seat: number, action: A, value: Value<A>) => Effect.Effect<void>
  /** Hold a button for one tick and release it for one. `ago` is how many seconds before the end of the first one it went down. */
  readonly press: (seat: number, input: Pressable, ago?: number) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Send a `Message.player` for a seat and run the tick that hears it. */
  readonly tell: (seat: number, message: Sent) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /**
   * Do what a click in the view of the first node of a class would: press a button, send a `Message.player`, or run something in
   * the node. Nothing happens while a node elsewhere captures everything. It dies when there is no such node.
   */
  readonly click: <const T extends Drawable>(
    type: T, what: Act | ((node: Offered<T>) => Act | Effect.Effect<unknown, never, any>)
  ) => Effect.Effect<void>
  /**
   * Press a physical button through the seat's bindings, or push a stick, for rebinding screens and buttons bound to two
   * actions. A seat that waits for a key takes it as the answer.
   */
  readonly tap: (seat: number, source: ButtonSource | StickSource) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /**
   * Put the page where the player has it. It is `"focused"` at first, `"visible"` behind another window, and `"hidden"`
   * behind another tab. What is held is let go when they leave, and the next tick hears of it.
   *
   * A page that is hidden gets its two last ticks here, as in a browser, and any other tick dies until it is shown again.
   * A room it is in goes on.
   *
   * @example
   * ```ts
   * import { Effect } from "effect"
   * import { Node } from "arcadekit"
   * import { Browser } from "arcadekit/browser"
   * import { Story } from "arcadekit/testing"
   *
   * class Page extends Node.Service<Page>()("Page", {
   *   make: Effect.gen(function*() {
   *     const paused = yield* Node.state(false)
   *     yield* Node.connect(Browser.away, () => paused.set(true))
   *     return { paused: paused.get }
   *   })
   * }) {}
   *
   * export const paused = Effect.gen(function*() {
   *   const story = yield* Story.run(Browser.node(Page, h => h.p("Harbour")))
   *   yield* story.show("hidden")
   *   yield* story.show("focused")
   *   return yield* story.read(page => page.paused)
   * })
   * ```
   */
  readonly show: (as: "focused" | "visible" | "hidden") => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Do what the nodes do before a displayed frame, this many seconds after the last one. */
  readonly display: (seconds: number) => Effect.Effect<void>
  readonly paint: Paint
  /**
   * The controls that a surface shows, laid out for its size. Without a browser there are no fonts, and each letter is half
   * as wide as the font is high.
   *
   * @example
   * ```ts
   * import { Effect } from "effect"
   * import { Node } from "arcadekit"
   * import { Browser, Canvas } from "arcadekit/browser"
   * import { Story } from "arcadekit/testing"
   * import { UI } from "arcadekit/ui"
   *
   * class Page extends Node.Service<Page>()("Page", {
   *   make: () => UI.Label.add("Title", { text: "Canyon", heading: 1, align: { x: "center", y: "start" } })
   * }) {}
   * const view = Browser.surface(Page, { size: "fill" })
   *
   * export const top = Effect.gen(function*() {
   *   const story = yield* Story.run(view)
   *   const { rect } = yield* story.ui(view, { size: [800, 600] }).find("heading", "Canyon")
   *   return rect.y
   * }).pipe(Effect.provide(Canvas.layer), Effect.scoped)
   * ```
   */
  readonly ui: (view: Surfaced<unknown, unknown>, options?: PaintOptions) => Ui<E, R>
}

const padState = ({ button = -1, axis = -1 }: { readonly button?: number; readonly axis?: number }): GamepadState => ({
  connected: true,
  axes: Array.from({ length: axis + 1 }, (_, at) => at === axis ? 1 : 0),
  buttons: Array.from({ length: button + 1 }, (_, at) => ({ pressed: at === button, value: at === button ? 1 : 0 }))
})

/** Use a source, or let go of it. A pointer is in the middle of the picture. */
function use(seat: Receiver, source: ButtonSource | StickSource, down: boolean) {
  switch (source._tag) {
    case "Key": return seat.key(source.code, down)
    case "Pad": return seat.poll(down ? [padState(source)] : [])
    case "PadAxis": return seat.poll(down ? [padState(source)] : [])
    case "PointerDown": {
      return seat.pointer({
        type: down ? "down" : "up", device: source.device === "any" ? "mouse" : source.device, id: 1, x: 0.5, y: 0.5,
        buttons: down ? buttonBit(source.button) : 0
      })
    }
    default: {
      const never: never = source
      throw new TypeError(`Unknown source ${JSON.stringify(never)}`)
    }
  }
}

type Running<V, E, PR> = Pick<PageOptions<E, PR>, "policies" | "record"> & Browser.PropsOf<V>

/**
 * Run a whole page headless, with every session it holds. Its views are not drawn. `paint` draws one of them on request. The
 * page needs an `Input.layer` for the actions that something on it listens to, as in a browser.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function run<const V extends Browser.Root<unknown>, E = never, PR = never>(
  view: V, ...given: {} extends Browser.PropsOf<V> ? [options?: Running<V, E, PR>] : [options: Running<V, E, PR>]
): Effect.Effect<Local<Browser.RootOf<V>, E, PR>, never, Exclude<Browser.Needs<V>, InScope<"Bindings"> | Painting | Scope.Scope> | Scope.Scope> {
  return Effect.gen(function*() {
    const options = (given[0] ?? {}) as PageOptions<E, PR> & { readonly props?: unknown }, { dt = 1 / 60 } = options
    const services = yield* Effect.context<never>(), input = layers(services), { actions } = input
    if (input.odd) yield* Effect.logWarning(input.odd)
    const saved = yield* (yield* BindingStore).load
    let presence: Presence = "focused"
    const page = open<E, PR>(above(view.kind as Kind, options.props ?? {}, input, saved), {}, services, {
      ...options, presence: () => presence, seats: input.seats.length, record: options.record ?? true, hold: (player, action, value, time) => seats.seats[Number(player)]!.hold(action, value, time),
      globals: new Set(actions.filter(({ control }) => control._tag === "Button" && control.global).map(({ id }) => id))
    })
    yield* Effect.addFinalizer(() => page.close)
    const { tree, bindings } = page
    const seats = stations({
      listening: () => tree.now(bindings.listening), changed: () => tree.now(bindings.changed),
      answer: (seat, source) => tree.now(bindings.answer(seat, source))
    }, input)
    const held = new Map<number, Map<string, number | Press>>()
    const own = (seat: number) => held.get(seat) ?? held.set(seat, new Map()).get(seat)!
    /** The axes that only a wheel drives, so that a number given for one can only be how far it was turned. */
    const wheels = new Set(actions.filter(action => {
      const sources = input.seats.flatMap((_, seat) => input.defaults(action, seat))
      return sources.length > 0 && sources.every(({ _tag }) => _tag === "Wheel")
    }).map(({ id }) => id))
    /** What each seat tells, for one tick. */
    const told = new Map<number, Sent>()
    /** What a tap uses for one tick. */
    let down: readonly (ButtonSource | StickSource)[] = []

    /** The first node of a class, and the tree that is at the tick the player is shown. */
    const first = (type: Drawable) => {
      for (const [source, { now }] of page.frame().sources) {
        const at = now.game?.tree.lease(now.game), live = at?.nodes().find(({ kind }) => kind.key === type.key)
        if (at && live) return { source, tree: at, live }
      }
      return undefined
    }

    /** The surfaces that a test looked at, and how. A player acts on what is drawn, and here nothing is. */
    const looked = new Map<Surfaced<unknown, unknown>, PaintOptions>("controls" in view ? [[view as unknown as Surfaced<unknown>, {}]] : [])
    const layOut = (view: Surfaced<unknown, unknown>) => {
      const { size, ...at } = looked.get(view)!, frame = page.frame()
      return tree.nodes().filter(({ kind }) => kind.key === view.type)
        .flatMap(live => view.controls(frame, { source: "", node: live.id }, at, size).map(one => ({ live, one })))
    }
    const beat = Effect.gen(function*() {
      if (tree.controls) for (const view of looked.keys()) layOut(view)
      for (const source of down) {
        seats.seats.forEach(seat => use(seat, source, true))
      }
      const frames = seats.frames(down.some(source => source._tag === "Pad") ? [] : undefined)
      for (const [seat, actions] of held) {
        const frame = frames[String(seat)]
        if (!frame) continue
        const turned = Object.fromEntries([...actions.keys()].filter(id => wheels.has(id)).map(id => [id, 0]))
        frames[String(seat)] = {
          ...frame, actions: { ...frame.actions, ...Object.fromEntries(actions) },
          ...(Object.keys(turned).length > 0 && { turned: { ...frame.turned, ...turned } })
        }
        // A press is heard once. The button stays held, as a key does.
        for (const [action, value] of actions) {
          if (typeof value === "object" && value.pressed) actions.set(action, { held: value.held, pressed: false })
        }
      }
      for (const [seat, message] of told) frames[String(seat)] = raise(frames[String(seat)]!, message)
      told.clear()
      yield* page.beat(frames)
      for (const source of down) {
        seats.seats.forEach(seat => use(seat, source, false))
      }
      down = []
      seats.refresh()
    })
    const step = Effect.suspend(() => {
      if (presence === "hidden") throw new Error("The page is hidden, and a browser runs no tick then. Bring it back with story.show(\"focused\")")
      return beat
    })

    return {
      get now() { return page.tick },
      tick: (ticks = 1) => {
        if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
        return Effect.forEach(Array.from({ length: ticks }), () => step, { discard: true })
      },
      read: what => Effect.sync(() => page.read(what)),
      look: (type, what) => Effect.sync(() => {
        const found = first(type)
        return found && Option.getOrUndefined(ask(found.tree, found.live, what as never))
      }),
      hold: (seat, action, value) =>
        Effect.sync(() => {
          if (typeof value !== "boolean") {
            for (const [{ id }, level] of levels(action, value as LevelOf<Action>)) own(seat).set(id, level)
            return
          }
          const was = own(seat).get(action.id)
          const pressed = value && !(typeof was === "object" && was.held && !was.pressed)
          own(seat).set(action.id, pressed ? pressing(true) : { held: value, pressed })
        }),
      press: (seat, input, ago = 0) =>
        Effect.gen(function*() {
          own(seat).set(input.id, pressing(true, ago / dt))
          yield* step
          own(seat).delete(input.id)
          yield* step
        }),
      tell: (seat, message) => Effect.suspend(() => {
        told.set(seat, message)
        return step
      }),
      click: (type, what) => Effect.sync(() => {
        const found = first(type)
        // A test that reaches for a node that is not there is wrong, and would otherwise pass for nothing.
        if (!found) throw new Error(`There is no ${type.key} to click in`)
        const { source, live } = found, spot = { source, node: live.id }
        const made = typeof what !== "function" ? what : (what as (shape: never) => unknown)(live.shape!.of as never)
        if (page.frame().sources.has(source)) page.raise({ _tag: "@arcadekit/raised", ...spot, doing: made })
        else throw new Error(`${nameOf(spot)} is gone`)
      }),
      tap: (seat, source) =>
        Effect.gen(function*() {
          if (!seats.tap(seat, source)) down = [...down, source]
          yield* step
          yield* step
        }),
      show: as => Effect.suspend(() => {
        const before = presence
        presence = as
        page.attention.notice()
        if (as !== "focused") {
          held.clear()
          for (const seat of seats.seats) seat.clear()
        }
        return as === "hidden" && before !== "hidden" ? Effect.forEach(Array.from({ length: lastBeats }), () => beat, { discard: true }) : Effect.void
      }),
      display: seconds => Effect.sync(() => page.display(seconds)),
      paint(view, { size, ...at } = {}) {
        const frame = page.frame()
        return tree.nodes().filter(({ kind }) => kind.key === view.type)
          .flatMap(({ id }) => view.paint(frame, { source: "", node: id }, at, size))
      },
      ui(view, options = {}) {
        looked.set(view, options)
        const now = () => {
          looked.set(view, options)
          return layOut(view)
        }
        const called = ({ role, name }: Pick<UI.Settled, "role" | "name">) => `${role} ${JSON.stringify(name)}`
        /** Do something as a pointer does, which is on the picture of the surface. */
        const at = (id: number, within: boolean, doing: (picture: object, middle: { readonly x: number; readonly y: number }, node: Live) => void) => Effect.suspend(() => {
          const found = now().find(({ one }) => one.node.id === id)
          if (!found) throw new Error("It is not shown any more")
          const { live, one } = found
          if (!one.seen) throw new Error(`${called(one)} is scrolled out of sight. Turn the wheel over what holds it, or give it the focus`)
          const { x, y, width, height } = one.seen, middle = { x: x + width / 2, y: y + height / 2 }
          const over = page.hands.at(live, middle.x, middle.y)
          // A wheel is for what scrolls, whichever of its controls is under it.
          if (!over || !(within ? inside(over.node, one.node) : over.node === one.node)) throw new Error(`A press on ${called(one)} ${over ? `lands on ${called(over)}` : "goes through it"}`)
          doing(live, middle, one.node)
          return step
        })
        return {
          all: Effect.sync(() => now().map(({ one }) => settledOf(one))),
          focused: Effect.sync(() => {
            const found = now().find(({ one }) => one.node === page.hands.focused)
            return found?.one.name
          }),
          find: (role, name) => Effect.sync(() => {
            const all = now().map(({ one }) => settledOf(one))
            const [found, ...more] = all.filter(one => one.role === role && one.name === name)
            const tapped = (then: (node: Live) => void) => found && at(found.node.node, false, (picture, middle, node) => {
              for (const type of ["down", "up"] as const) page.hands.move(picture, { id: -1, type, device: "touch", buttons: 0, ...middle })
              then(node)
            })
            const written = (then: (node: Live) => void) => Effect.suspend(() => {
              if (role !== "textbox") throw new Error(`Nobody can write in ${called({ role, name })}`)
              return tapped(then)!
            })
            if (found && more.length === 0) return {
              ...found,
              tap: tapped(() => {})!,
              type: text => written(node => page.hands.write(node, text)),
              enter: written(node => page.hands.press(node)),
              wheel: ({ x = 0, y = 0 }) => at(found.node.node, true, (picture, middle) => void page.hands.turn(picture, middle, { x, y }))
            }
            const named = all.filter(one => one.name).map(called).join(", ") || "nothing with a name"
            throw new Error(`There ${found ? `are ${more.length + 1}` : "is no"} ${role} ${JSON.stringify(name)}. There is ${named}`)
          })
        }
      }
    } satisfies Local<unknown, E, PR>
  }) as never
}

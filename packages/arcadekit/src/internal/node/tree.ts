/**
 * The running tree of nodes.
 *
 * Every node is an Effect service. Its `make` runs when the node joins the tree: it adds children, declares state and
 * connects handlers. After that only handlers run. The tree owns every cell of state, so a commit is a plain tree of
 * values, and going back to one is putting those values back.
 *
 * A node has an `id`, which says who it is, and a `seq`, which says when it joined. In most games both are one number
 * that counts up. In a game with `authority: "server"` the gaps between such ids would tell a player that something they
 * cannot see joined, so there the id is a number that only the match can work out.
 *
 * A node that has to be made again runs `make` as it first did: at the same tick, with the same ids and the same random
 * numbers. What was saved is put over it afterwards. So `make` never learns that it is being repeated. What it could
 * learn from the rest of the game is refused, because the rest of the game has moved on. That goes for the state of the
 * nodes above it too: see `NodeStateError`.
 */
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Random from "effect/Random"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import type { Unknown } from "../../Known.js"
import { freeze } from "../data.js"
import { NodeFailed, NodeStateError, unknown } from "../errors.js"
import { eachIn, type Geometry, namedIn, type Shelf } from "../geometry.js"
import { jsonOf, textOf } from "../json.js"
import { type Placed, Players } from "../kernel/players.js"
import { byText } from "../kernel/records.js"
import type { Act, Frame } from "../../input/frame.js"
import type { Box } from "../../browser/Canvas.js"
import type { Mat3 } from "../../math/Mat3.js"
import type { State, SystemClock } from "../kernel/records.js"
import type { Attention } from "../page/attention.js"
import type { Cursors } from "../page/cursors.js"
import type { Hands } from "../page/hands.js"
import type { Holding } from "../page/holding.js"
import type { Pointing } from "../page/pointing.js"
import { type Drive, driven } from "./bots.js"
import { type Hidden, noted, unseen } from "./known.js"
import { namesOf } from "./look.js"
import type { Speaking } from "./part.js"
import type { Pieces } from "./pieces.js"
import type { Turn } from "./maps.js"
import { type Area, type Lacks, nothing } from "./missing.js"
import { canName, unnameable } from "./name.js"
import { type Capture, inside, nobody, type Routing, route } from "./routing.js"
import type { Source } from "./source.js"
import { type Clock as Kept, clockAt, exact, paceAt, type Scaled, Ticks, type Time, timeAround } from "./time.js"

export type Run<A = void> = Effect.Effect<A, never, any>

/** Turns a value into JSON and back, for a checkpoint. The services are those of the program that loads it. */
export interface Codec {
  readonly encode: (value: unknown) => unknown
  readonly decode: (json: unknown, services: Context.Context<never>) => unknown
  /**
   * Set for a store, such as an ECS world. The value itself has nothing but functions and numbers in it, and only its JSON
   * says what it holds. So that is what is compared and searched, and each player is told their own.
   */
  readonly store?: true
  /** Set for a value that is told in pieces. */
  readonly pieces?: Pieces
}

/** The player a branch of the tree belongs to, which never changes. */
export interface Owner {
  readonly id: string
  readonly slot: number
}

/** The owner of the branch a node is in. A branch in a branch has its own. */
export class Me extends Context.Service<Me, Owner>()("arcadekit/Player/Me") {}

/** Whose a branch of a page is: a seat of this machine, and the player it plays when the branch is about a match. */
export interface Sitter {
  readonly seat: number
  readonly player: Owner | undefined
  /** The match that the player is in. */
  readonly match?: Live | undefined
}

/** The seat that the branch of a page belongs to. */
export class Here extends Context.Service<Here, { readonly id: number }>()("arcadekit/Seat/Me") {}

/** The match and the seat that a branch of a page is about, for what changes the input that goes there. */
export class Plays extends Context.Service<Plays, { readonly match: Live; readonly seat: number }>()("arcadekit/Seat/Plays") {}

/** What a branch knows of whose it is. */
const about = (whose: Owner | Sitter): Context.Context<never> => {
  if (!("seat" in whose)) return Context.make(Me, whose) as Context.Context<any>
  const here = Context.make(Here, Object.freeze({ id: whose.seat }))
  const { seat, player, match } = whose
  return (player && match ? Context.add(Context.add(here, Me, player), Plays, { match, seat }) : here) as Context.Context<any>
}

/** One node of a commit. Nodes that did not change are the same object in the next one. */
export interface Saved {
  readonly id: number
  /** Which of all nodes it was to join, when its id does not say so. */
  readonly seq?: number | undefined
  readonly type: string
  readonly name: string
  readonly props: unknown
  readonly cells: readonly unknown[]
  /** Nodes that `make` adds by name, or the members of a group in the order they joined. */
  readonly children: readonly Saved[]
  /** What the match stood at when the node was made. Only the root and members of a group are ever made again alone. */
  readonly born?: Born | undefined
  /** Whose branch it is the top of. */
  readonly owner?: Owner | undefined
  /** It has ended. A child that `make` adds is still saved then, because its parent holds what it offers. */
  readonly freed?: true | undefined
}

export interface Born {
  readonly tick: number
  readonly random: number
}

/** A whole tree at one tick. */
export interface Image {
  readonly tick: number
  readonly dt: number
  readonly next: number
  readonly random: number
  /** Everybody in the match, in slot order. */
  readonly players: readonly Placed[]
  /** Buttons that stay with whoever captured their press, until they are let go. */
  readonly spent?: Routing["spent"]
  readonly servers: Readonly<Record<string, unknown>>
  readonly root: Saved
}

/** What the runtime knows of a node class. */
export interface Kind {
  readonly key: string
  readonly make: (props: any) => Run<unknown>
  /** The schema of its props, for a node that joins a group and is saved with them. */
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
  /** The class of the members, for a group. */
  readonly of?: Kind
  /** Set for a node that only holds what another one puts in it. */
  readonly box?: true
  /** Set for a mode. What it declares lasts as long as the mode does, and is of the node that has the mode. */
  readonly mode?: true
}

/** The node itself, or the one that has it when it is a mode. */
export function actor(node: Live): Live {
  let at = node
  if (at.kind.mode) while (at.kind.box && at.parent) at = at.parent
  return at
}

export interface Listener {
  readonly node: Live
  /** The node it was connected for: the node itself, or the member of a group. */
  readonly owner: Live
  readonly seq: number
  readonly hear: (value: any) => Run
  /**
   * It only listens in, as what plays a sound does. No press waits for it, and it hears what ends its own node, until it
   * leaves by itself.
   */
  readonly aside?: true
}

/** One time a node of a game emitted a signal, for a page that listens. A tick that runs again says it again. */
export interface Echo {
  readonly tick: number
  /** The id of the node that declared the signal, when what holds it was born, and which of its signals it is. */
  readonly by: number
  readonly born: Born
  readonly at: number
  readonly value: unknown
}

/** Nodes of a game with `authority: "server"` have no number below this one but the root, so that a reference is told from a small number. */
export const least = 2 ** 32

/** Which of all nodes it was to join. */
export const seqOf = ({ id, seq = id }: Pick<Saved, "id" | "seq">) => seq

export const bornOf = (node: Live): Born => node.born ?? bornOf(node.parent!)

/** The nearest node that joined a group, or the root. Everything below it that did not join one was made with it. */
export const unitOf = (node: Live): Live => node.born || !node.parent ? node : unitOf(node.parent)

/** Who hears an event, in the order in which the nodes joined. That order is the same on every machine. */
export class Channel<out A = any> {
  declare readonly "~arcadekit/Node/Of": A
  private readonly listeners: Listener[] = []
  /** The node that declared it, and which of its signals this is. What comes from outside the tree has neither. */
  constructor(readonly of?: { readonly node: Live; readonly at: number }) {}
  add(listener: Listener) {
    this.listeners.push(listener)
    return () => {
      const at = this.listeners.indexOf(listener)
      if (at >= 0) this.listeners.splice(at, 1)
    }
  }
  /** Whether anybody listens. */
  get heard() {
    return this.listeners.length > 0
  }
  /** Whether a node in or below this one listens. */
  heardIn(node: Live) {
    return this.listeners.some(it => !it.aside && !it.owner.freed && inside(it.node, node))
  }
  /** Tell everyone, or those of them who may hear it. */
  tell(value: unknown, may?: (node: Live) => boolean): Run {
    if (this.of) this.of.node.tree.echo(this.of, value)
    if (this.listeners.length === 0) return Effect.void
    // A handler may free or spawn a listener, so this event goes to those who listened when it happened. The order in
    // which they connected says nothing: a node that was made again connected late.
    const heard = this.listeners.toSorted((a, b) =>
      a.node.seq - b.node.seq || a.owner.seq - b.owner.seq || a.seq - b.seq)
    return Effect.forEach(heard, ({ node, owner, hear, aside }) =>
      owner.freed && !aside || may && !may(node) ? Effect.void
        : node.freed && aside ? Effect.provide(hear(value), contextOf(node)) as Run
        : within(node, () => hear(value)), { discard: true })
  }
}

/** How poses of one dimension are combined. */
export interface Space<P> {
  readonly identity: P
  /** `own` as seen from outside `above`. */
  readonly compose: (above: P, own: P) => P
  /** `pose` as seen from `above`, which `compose` takes back. */
  readonly relative: (above: P, pose: P) => P
  readonly lerp: (from: P, to: P, t: number) => P
}

interface Place {
  readonly space: Space<any>
  /** Where it is, relative to what carries it. Without an answer it is nowhere, and is not drawn. */
  readonly own: () => any
  /** The state that says so. A place that is worked out has none. */
  readonly cell: number | undefined
  /** A body moves by itself, so what carries its node does not carry it. */
  readonly free: boolean
  /** Whether `own` is being asked. Its node is without a place then, and without the scale that comes after that. */
  asking?: boolean
}
/** Ask what can depend on where its node is. While that is being asked, the node is where it would be `without` it. */
export function answering<A>(asked: { asking?: boolean }, ask: () => A, without: A): A {
  if (asked.asking) return without
  asked.asking = true
  try {
    return ask()
  } finally {
    asked.asking = false
  }
}

/** Something with a size, which a layout puts somewhere before a page is drawn. */
export interface Control<P = any> {
  readonly space: Space<P>
  /** Whether it says where the controls below it go. */
  readonly arranges: boolean
  /** Where the last layout put it, from what holds it. Nothing, while it is not shown. */
  at: P | undefined
  /** Whether what it is scrolled in shows nothing of it, so that it need not be drawn. */
  away?: boolean
}

export interface Clocked {
  readonly cell: number
  readonly run: Run
  readonly time: Time
}

/** The state of a countdown, in ticks. A stopped one is null. */
export type Countdown = typeof Countdown.Type
export const Countdown = Schema.NullOr(Schema.Struct({
  left: Ticks.check(Schema.isGreaterThan(0)), every: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
}))

/** What a cell of a page held before a tick changed it. */
interface Before {
  readonly tick: number
  readonly value: unknown
  /** Whether it had followed from a prediction. */
  readonly guess: boolean
}

export class Live {
  /** Null until the node is made. */
  shape: { readonly of: unknown } | undefined
  freed = false
  /** Whether it left the tree for good, so that no commit after this one holds what it was. */
  gone = false
  /** Whether anything in or below this node differs from `last`. */
  touched = true
  last: Saved | undefined
  cells: unknown[] = []
  /** Only on a page: what the last change of each cell took the place of. A game has the commit before this one. */
  before: Map<number, Before> | undefined
  readonly codecs: (Codec | undefined)[] = []
  /** What reads each cell of `Node.state`. A tool finds the name of a cell by it, in what the node offers. */
  readonly reads: unknown[] = []
  /** What a tool shows of a cell that holds a moment on a clock, which says little by itself. */
  readonly shows: (((value: any) => unknown) | undefined)[] = []
  children: Live[] = []
  place: Place | undefined
  control: Control | undefined
  readonly processes: Run[] = []
  readonly timers: Clocked[] = []
  readonly captures: Capture[] = []
  /** What it does with the controls of a player. */
  readonly drives: Drive[] = []
  /** What it does with the axes that a match is sent. */
  readonly turns: Turn[] = []
  /** What of it some players may not know. */
  readonly hidden: Hidden[] = []
  /** What it works out after each tick. */
  readonly reveals: Run[] = []
  /** How many signals it declared. */
  signals = 0
  /** What a page draws for this node, in the order it was declared, behind the nodes below it. */
  readonly drawings: Drawing[] = []
  /** What runs before each displayed frame, with the seconds since the last one. */
  readonly frames: ((seconds: number) => Run)[] = []
  /** What a node that follows another one still plays when that one is gone. */
  ending: Run | undefined
  /** What a page node does right before it goes, while it still knows where it is. */
  parting: (() => void)[] | undefined
  /** The surface it was last drawn on, with all below it. */
  screen: Screen | undefined
  /** What a server keeps for this node, such as its body. */
  readonly parts = new Map<string, unknown>()
  /** Geometry that its `make` gives a server. A checkpoint only names it, because `make` gives the same whenever it runs. */
  readonly gives: Geometry[] = []
  /** The cells that a page has set because of a prediction. */
  guesses: Set<number> | undefined
  /** Whether a page added it because of a prediction. */
  readonly guessed: boolean
  /** Its own clock, if it has a time scale. */
  scaled: Scaled | undefined
  /** Whether what it declares right now goes with the time around it, and not with its own. */
  apart = false
  /** Whether it goes with the time around its parent. */
  readonly beside: boolean
  /** Its time, and the time around it. Each is there once somebody asked. */
  time: Time | undefined
  timeAround: Time | undefined
  /** Undone when the node ends. */
  readonly undo: (() => void)[] = []
  /** The ids of the members that the `make` of the node it is in added to a group. It adds as many whenever it runs. */
  made: number[] | undefined
  /**
   * Set on a group: makes one member, which belongs to somebody if it is a branch. What holds a mode has a class for each
   * of them, and makes the one that is on unless it is told another `type`.
   */
  join: ((props: unknown, whose?: Owner | Sitter, type?: string) => Run<Live>) | undefined
  /** Set on a group of branches: ends those of who has left, and makes the ones that are missing. */
  tend: ((players: readonly Placed[]) => Run) | undefined
  context: Context.Context<never> | undefined
  constructor(
    readonly tree: Tree, readonly kind: Kind, readonly name: string, readonly props: unknown,
    readonly parent: Live | undefined, readonly id: number,
    /** Which of all nodes it was to join. */
    public seq: number, readonly born: Born | undefined,
    /** What was around it when it was added: the services of the program, and what a node above provides. */
    readonly services: Context.Context<never>, readonly owner?: Owner | undefined
  ) {
    this.guessed = tree.guess
    this.beside = parent?.apart ?? false
  }
}

/** What one node of a page adds to a surface: shapes, the camera that looks at them, that they are a picture of their own, how much is seen of them, how large they are, or what is around them. */
export type Drawing = { readonly by: By } & (
  /** Draws something around the shapes of all that is below the node, such as what cuts them. */
  | { readonly _tag: "Around"; readonly around: (key: string, shapes: readonly any[]) => readonly unknown[] }
  /** What `stays` is drawn from the origin of the picture, whatever carries the node. */
  | { readonly _tag: "Shapes"; readonly stays: boolean; readonly draw: (at: Seen) => unknown }
  /**
   * Looks at the picture. `chosen` is 0 for one that was never made current, and higher for one that was so later. `look`
   * gives a `Sight`, or an effect that gives one. `pose` is where it is at a tick, for what is not drawn.
   */
  | { readonly _tag: "Camera"; readonly chosen: () => number; readonly look: (at: Seen) => unknown; readonly pose: Run<unknown> }
  /** A picture of its own, which fills the surface. */
  | { readonly _tag: "Layer"; readonly box?: undefined }
  /** One that fills only `box` of the surface. `clip` cuts shapes to that, with the renderer that the node asked for. */
  | { readonly _tag: "Layer"; readonly box: Run<Box>; readonly clip: Clip }
  /** For the node and all below it. `opacity` gives a number, nothing to hide them, or an effect that gives those. `fade` draws a shape with it. */
  | { readonly _tag: "Item"; readonly opacity: (at: Seen) => unknown; readonly fade: (key: string, opacity: number, shape: any) => unknown }
  /**
   * For the node and all below it, after its place. `own` gives its matrix, and nothing while it is being asked.
   * `put` draws shapes through a matrix.
   */
  | { readonly _tag: "Scale"; readonly own: (node: Live) => Mat3 | undefined; readonly put: (key: string, matrix: Mat3, shapes: readonly any[]) => unknown }
)
/** Show only what lies in the box. */
export type Clip = (key: string, box: Box, shapes: readonly any[]) => unknown
/** The renderer that a node draws with, and the name that a program provides it under. */
export interface By<R = any> {
  readonly name: string
  readonly renderer: R
}
/** The surface that is drawn, and how far the display is from the last tick to this one. */
export interface Seen {
  readonly alpha: number
  readonly size: readonly [number, number]
}

/** What a node can know of the surface it is drawn on. */
export interface Screen {
  /**
   * Its logical size. For a surface that fills its element it is the size of that element now, in CSS pixels, which can
   * have a fraction.
   */
  readonly size: readonly [number, number]
  /**
   * Milliseconds of processor time that the last draw of it took. Time on the graphics card is not in it. It is zero
   * before the first draw.
   */
  readonly cost: number
  /**
   * Milliseconds the graphics card needed for a recent draw of it. The number arrives some frames after that draw, and
   * stays until a newer one does. Not every draw is timed, and Canvas 2D never is.
   */
  readonly gpuCost: number | undefined
}

/** Something that acts on the whole tree once per tick, after every node has processed, such as physics. */
export interface Server {
  value: unknown
  /** Whether nothing in the game uses it. It is dropped then, because a game that is loaded does not know of it either. */
  readonly idle: () => boolean
  readonly initial: () => unknown
  readonly codec: Codec
  readonly step: Run
  /** The same without these nodes, for a page that may not know of them. It only answers questions. */
  readonly without?: (value: unknown, nodes: readonly number[]) => unknown
  /** Take the value that goes with the nodes as they stand, from one that a page guessed or without any. `had` says which nodes lived in that guess. */
  readonly proceed?: (guessed: unknown, had: (node: number) => boolean) => void
}

/** The node whose code is running. */
export class Current extends Context.Service<Current, Live>()("arcadekit/Node/Current") {}

/** Present while `make` runs. State, children and handlers can only be declared there. */
export class Making extends Context.Service<Making, Live>()("arcadekit/Node/Making") {}

/** The node that is made. Without one, `call` says where it belongs. */
export const making = (call: string): Effect.Effect<Live, never, Making> => Effect.map(Effect.serviceOption(Making), node => {
  if (Option.isSome(node)) return node.value
  throw new TypeError(`${call} works only in the \`make\` of a node, and not in a handler or in what a group does for each member. ` +
    "For a member, call it in the `make` of its class")
}) as Effect.Effect<Live, never, Making>

/** Where the children go that are added while `make` runs: to the node that is made, or into a box that it fills. */
export class Into extends Context.Service<Into, Live>()("arcadekit/Node/Into") {}

/** Present while handlers may be connected: in `make`, and for each member that joins a group. The handler ends with `owner`. */
export class Wiring extends Context.Service<Wiring, { readonly owner: Live }>()("arcadekit/Node/Wiring") {}

/** What a node was given, without what only the `make` had that added it. */
export const givenTo = (node: Live) => Context.omit(Current, Making, Into, Wiring)(node.services as Context.Context<any>)

export const pathOf = (node: Live): string => node.parent ? `${pathOf(node.parent)}/${node.name}` : node.name

/**
 * Before the state of a node is read or changed. Two things would not have the same answer after a rollback: a node that
 * is gone, and the rest of the game while a node is being connected to it.
 */
export function reach(node: Live, doing: Doing = "Reading", read?: unknown) {
  if (node.gone) {
    throw new TypeError(`${pathOf(node)} is gone. What \`spawn\` returned is good for as long as the node lives. ` +
      "Keep its Node.self in a state, and find it with Node.part")
  }
  const { tree } = node, { wiring } = tree
  if (wiring !== undefined && !(wiring && inside(node, wiring))) throw new TypeError(onlyConnects)
  if (strays(node)) throw strayed(node, doing, read)
}

/** What is done with the state of a node. */
export type Doing = "Reading" | "Changing"

/**
 * Whether a node is outside of the one that is being made. What is inside came from that same `make`, so it is the same
 * again whenever that runs. A page never makes a node a second time.
 */
const strays = (node: Live): boolean => {
  const { tree } = node, { maker } = tree
  if (tree.making === 0 || tree.page) return false
  for (let at: Live | undefined = node; at; at = at.parent) if (at.id === maker) return false
  return true
}

/** `read` is the Effect that gives the value, by which the other node may have named it. */
function strayed(node: Live, doing: Doing, read: unknown): NodeStateError {
  const { tree } = node, maker = tree.byId.get(tree.maker!)!
  const called = (it: Live) => `${pathOf(it)} (${it.kind.key})`
  const name = read === undefined ? undefined : namesOf(node).get(read), it = name ?? (node.join ? "them" : "it")
  const reading = doing === "Reading", what = reading ? "read" : "change"
  // A holder is no class of the game, so its key would say nothing to whoever wrote that.
  const other = node.join ? `the members of ${pathOf(node)}` : name === undefined ? called(node) : `${name} of ${called(node)}`
  // The branch of a player gets its props in another way than a member that a handler spawns.
  const spawned = maker.owner ? "adds it." : name === undefined ? "spawns it." : `spawns it: spawn({ ${name} }).`
  return new NodeStateError({
    node: pathOf(maker), other: pathOf(node),
    message: `Cannot ${what} external state during make.

  Node:       ${called(maker)}
  ${`${doing}:`.padEnd(12)}${other}

  make may run again during loading, joining or rollback.
` + (reading ? `  Reading another node's state here can produce different
  results each time the node is instantiated.

  To remember the value at spawn:
    Pass it as a prop when ${maker.parent!.name} ${spawned}${tree.hides ? `
    Everyone who may know the node receives its props.` : ""}

  To follow the current value:
    Read ${it} inside a handler instead.
` : `  Changing another node here would then change it again.

  To change it at spawn:
    Change ${it} in the handler that spawns ${maker.kind.key}.

  To change it later:
    Change ${it} inside a handler of ${maker.kind.key}.
`)
  })
}

/**
 * The same effect, which fails at the line of a `make` that may not run it. `yield*` asks for the iterator at that line.
 * The effect itself runs later, when nothing knows the line anymore.
 */
export function inPlace<E extends Effect.Effect<any, any, any>>(node: Live, effect: E, doing: Doing = "Reading", read: unknown = effect): E {
  const begin = effect[Symbol.iterator]
  const start = () => {
    if (strays(node)) {
      try {
        reach(node, doing, read)
      } catch (error) {
        ;(Error as { captureStackTrace?: (error: unknown, below: unknown) => void }).captureStackTrace?.(error, start)
        throw error
      }
    }
    return begin.call(effect)
  }
  return Object.defineProperty(effect, Symbol.iterator, { value: start })
}

/** Say that a node changed. */
export function touch(node: Live) {
  reach(node, "Changing")
  if (node.tree.reading) throw new TypeError("A view reads the game. Only the game's own handlers can change it")
  for (let at: Live | undefined = node; at && !at.touched; at = at.parent) at.touched = true
}

/** Say that a page asks for something that this node only has because of a prediction. */
export function heed(node: Live) {
  if (node.tree.agreed) {
    throw new TypeError(`${pathOf(node)} keeps something that was only predicted, so it cannot say what is confirmed. ` +
      "Set it from `.confirmed` or `Node.confirmed`, in a handler or a process that asks for nothing predicted")
  }
  node.tree.suspect()
}
/** The same for a cell, whenever it is read. */
export function recall(node: Live, at: number) {
  if (node.guesses?.has(at)) heed(node)
}
/** Say that a cell is set. When that follows from a prediction, so does the value from now on. */
export function mark(node: Live, at: number, guess = node.tree.guess) {
  if (guess) (node.guesses ??= new Set()).add(at)
  else node.guesses?.delete(at)
}

/**
 * Put a value in a cell. The first one of a tick leaves behind what was there, because a page is drawn on its way from the
 * last tick. What is set between two ticks is there at once, and so is what a node that has just come is given.
 */
export function write(node: Live, at: number, value: unknown) {
  const { tree } = node, { tick } = tree
  // What this page may not know stays unknown, whatever it thinks that a rule makes of it.
  if (tree.journal && node.cells[at] === unseen) return
  if (tree.page) {
    if (!tree.beat) node.before?.delete(at)
    else if (node.before?.get(at)?.tick !== tick && bornOf(node).tick < tick) {
      (node.before ??= new Map()).set(at, { tick, value: node.cells[at], guess: node.guesses?.has(at) === true })
    }
  }
  const was = node.cells[at]
  node.cells[at] = value
  tree.journal?.push(() => { node.cells[at] = was })
}
/** What a cell holds, or what it held at the last tick when a page is asked for that. */
export function valueOf(node: Live, at: number): unknown {
  const { tree } = node, { tick, earlier, agreed } = tree, before = earlier ? node.before?.get(at) : undefined
  // What was only predicted then is not confirmed now.
  return tree.answer(before?.tick === tick && !(agreed && before.guess) ? before.value : node.cells[at])
}

/** The tree, for a question about the rest of the game. `make` gets no answer, because it could not get the same one again. */
export function rest({ tree }: Live): Tree {
  // A page never makes a node a second time, so there is no other answer to be wrong about.
  if (tree.making > 0 && !tree.page) {
    throw new TypeError("While a node is made, it cannot look at the rest of the game. Ask in a handler, or pass it as a prop")
  }
  if (tree.wiring !== undefined) throw new TypeError(onlyConnects)
  return tree
}

const MaxDepth = 256

/** Whether something failed because it asked for what this machine may not know, however deep in what it did. */
export const isUnknown = (error: unknown): boolean => error === unknown || error instanceof NodeFailed && isUnknown(error.cause)

/**
 * Do all of this, or nothing of it when it asks for what the page may not know. That is for a page that runs ahead of its
 * room, which sends what came of it. Everywhere else it fails as it is.
 */
export const wholly = <A, E, R>({ tree }: Live, run: Effect.Effect<A, E, R>): Effect.Effect<A | void, E, R> => Effect.suspend(() => {
  const back = tree.mark()
  if (!back) return run
  const { lacked: before } = tree
  tree.lacked = false
  // What this lacked is no reason to take back what is around it.
  const over = () => {
    const { lacked } = tree
    tree.lacked = before
    return lacked
  }
  return Effect.matchCauseEffect(run, {
    onSuccess: (value): Effect.Effect<A | void, E> => over() ? Effect.sync(back) : Effect.succeed(value),
    onFailure: cause => over() || isUnknown(Cause.squash(cause)) ? Effect.sync(back) : Effect.failCause(cause)
  })
})

/**
 * Run what a node does, with everything above the node in reach. A node that has been freed does nothing. On a page that
 * runs ahead it is done wholly or not at all, unless it is a `part` of what runs already. When it fails there, it is not
 * done, and the room says what comes of it.
 */
export const within = <A>(node: Live, effect: () => Run<A>, part = false): Run<A | void> => Effect.suspend((): Run<A | void> => {
  if (node.freed) return Effect.void
  const { tree } = node, { running: before, guess, lacked: short } = tree, back = part ? undefined : tree.mark()
  // Something that waited changes a page between two ticks. What follows from it is one piece of work all the same.
  if (!tree.busy) return Effect.sync(() => tree.now(within(node, effect, part)))
  if (tree.depth >= MaxDepth) throw new Error(`${pathOf(node)}: signals still answer each other after ${MaxDepth} calls`)
  tree.running = node
  tree.depth++
  if (back) tree.lacked = false
  // It has all there is, so it takes the place of what the caller had. Merging the two would cost more than most handlers.
  // Every node runs through here in every tick, so this takes as few steps as it can.
  return Effect.matchCauseEffect(Effect.updateContext(Effect.suspend(effect), () => contextOf(node) as Context.Context<any>), {
    onSuccess: value => {
      tree.running = before
      tree.learned = tree.guess
      tree.guess = guess
      tree.depth--
      if (!back) return Effect.succeed(value)
      const { lacked } = tree
      tree.lacked = short
      if (!lacked) return Effect.succeed(value)
      back()
      return Effect.void
    },
    onFailure: (cause): Run<A | void> => {
      tree.running = before
      tree.guess = guess
      tree.depth--
      if (!back) return blame(node, cause)
      // A page can have a state that the room never has, and what fails on that says nothing of the match. A rule that
      // is wrong in itself fails in the room too.
      back()
      const { lacked } = tree
      tree.lacked = short
      return lacked || isUnknown(Cause.squash(cause)) ? Effect.void : Effect.logDebug(`${pathOf(node)} failed ahead of the room`, cause)
    }
  })
})

/** A node that is saved with its props says so when it is made, not when the match is first saved. */
function onlyData(kind: Kind, props: unknown) {
  for (const [name, value] of Object.entries(Object(props))) {
    if (Effect.isEffect(value) || typeof value === "function") {
      throw new TypeError(`"${name}" of ${kind.key} is ${typeof value === "function" ? "a function" : "an Effect"}. ` +
        "The members of a group are saved with their props, so pass data, and ask a node above for what changes")
    }
  }
}

/** Name the node something went wrong in. The innermost one wins. */
function blame(node: Live, cause: Cause.Cause<never>) {
  const error = Cause.squash(cause)
  return Effect.die(error instanceof NodeFailed || error instanceof NodeStateError ? error : traced(new NodeFailed({ node: pathOf(node), cause: error }), cause))
}

/** `Effect.fn` writes in the cause which function called which. Only the error goes on from here, so its stack says it. */
function traced(failed: NodeFailed, cause: Cause.Cause<never>) {
  const calls = Cause.annotations(cause), { name, message } = failed
  if (Option.isSome(Context.getOption(calls, Cause.StackTrace))) {
    failed.stack = Cause.prettyErrors(Cause.annotate(Cause.die({ name, message }), calls))[0]!.stack!
  }
  return failed
}

/** What a handler of this node can ask for: the services of the program, and every node from this one up. */
export function contextOf(node: Live): Context.Context<never> {
  if (node.context) return node.context
  if (!node.shape) throw new Error(`${pathOf(node)} is not ready yet`)
  return node.context = Context.mergeAll(
    ...node.parent ? [contextOf(node.parent) as Context.Context<any>] : [],
    givenTo(node),
    Context.make(Context.Service<unknown, unknown>(node.kind.key), node.shape.of),
    Context.make(Current, node)
  ) as Context.Context<never>
}

/** The channel of an action or a message, apart from those of the match and its authority. */
const did = (action: string, player = "") => `did/${action}/${player}`

interface Names {
  readonly has: (name: string) => boolean
}
type Tags = Names & { readonly keys: () => Iterable<string> }

/** What a tree starts from. */
export interface Start extends Born {
  readonly dt: number
  /** Where the tree has the ids of its nodes and its random numbers from. */
  readonly sourceOf: (tree: Tree) => Source
  /** Buttons that no node may hold back. */
  readonly globals?: ReadonlySet<string> | undefined
  /** The ids of the actions the game lists, for a part that can say early that one is missing. */
  readonly actions?: Names | undefined
  /** The tags of the messages the game takes from a player. */
  readonly plays?: Tags | undefined
  /** Whether the game is for one player, whose all of it then is. */
  readonly solo?: boolean | undefined
  /** Set for a second tree of a game, which only makes again what the game has made. */
  readonly copy?: boolean | undefined
  /** Set when the game has begun already, so that its root is only made again. What it does once, when it is new, has happened. */
  readonly again?: boolean | undefined
  /** Set for a tree that can lack something that the game has. Then a read can fail with `unknown`. */
  readonly part?: boolean | undefined
  /** `false` for a tree that is only told what its nodes hold. No server took a step for it, so its servers have nothing to say. */
  readonly steps?: boolean | undefined
  /** Given to each tree of a game that can keep something from a player. */
  readonly hides?: Map<string, boolean> | undefined
  /** Set for the tree of a page, which belongs to this machine alone. It is never saved, rolled back or replayed. */
  readonly page?: Page | undefined
}

/** What players did in one tick. */
export interface Done {
  /** Each press, and each message with its data, by member and then in the order they were made. */
  readonly events: readonly { readonly player: string; readonly action: string; readonly data?: unknown }[]
  /** Where an action of a member stands, as a number. Nothing when nobody can say that here. */
  readonly level: (player: string, action: string) => number | undefined
}

/** What enters one tick of a tree. */
export interface Beat {
  readonly tick: number
  /** Everybody in the match, in slot order. */
  readonly players: readonly Placed[]
  readonly frames: Readonly<Record<string, Frame>>
  /** Reads what players did out of their frames. */
  readonly read: (frames: Readonly<Record<string, Frame>>) => Done
  /**
   * On a page that runs ahead of its room: whether the controls of this player are worked here, by a device or by a bot.
   * What the others do is not known, but for what the room tells of it.
   */
  readonly works?: ((player: string) => boolean) | undefined
  /** `from` says who said it and who may hear it. */
  readonly announce: (message: { readonly _tag: string }, from: Speaking) => void
  /**
   * Set for a tick that runs on only a part of the game. A rule that fails in it, or that asks for what is not known here,
   * is taken back as a whole. What nodes revealed stays as it was, and only a new node works it out.
   */
  readonly undoes?: boolean | undefined
  /** Told what the players and the bots do, before anything hears of it. */
  readonly done?: ((done: Done) => void) | undefined
  /** Told when a node asks where an action of a player stands. `hears` says whether the action reaches that node. */
  readonly asked?: ((node: Live, player: string, action: string, hears: boolean) => void) | undefined
  /**
   * On a page that runs ahead of its room: keeps the buttons that a bot held down in each tick, by the name of the bot.
   * The room never tells of them.
   */
  readonly downs?: {
    readonly at: (bot: string, tick: number) => readonly string[] | undefined
    readonly keep: (bot: string, tick: number, down: readonly string[]) => void
  } | undefined
  /** Measures the tick for a tool. */
  readonly timer?: SystemClock | undefined
}

/** A group of a page whose members come and go with the nodes of a game. */
export interface Follow {
  readonly holder: Live
  /** The class of the nodes to follow. */
  readonly type: string
  /** The node that holds the session. Without one it is the game node that the nearest node above follows. */
  readonly from: Live | undefined
  /** Only the nodes in the branch of a player who sits at this machine. */
  readonly mine: boolean
}

/** What a page can do and a game cannot, because a game has to run the same way everywhere. */
export interface Page {
  /** Run something that may wait, for as long as the node lives or until it is stopped. */
  readonly fork: (node: Live, effect: Effect.Effect<unknown, unknown, any>) => () => void
  /** Keep the members of a group those nodes of a game that are of one class. */
  readonly follow: (follow: Follow) => Run
  /** Press a button or send a message for a player in the next beat. */
  readonly act: (act: Act, player: string | undefined) => void
  /** The seats of this machine, which never change. */
  readonly seats: readonly number[]
  /** The seats that play in the match a node holds, and whom. It is the same list until that changes. */
  readonly playing: (match: Live) => readonly { readonly seat: number; readonly player: Owner }[]
  /** What the players do with the controls. */
  readonly hands: Hands
  /** What they hold with an element or a control. */
  readonly holding: Holding
  /** Where they point. */
  readonly pointing: Pointing
  /** The cursors of its menus. */
  readonly cursors: Cursors
  /** Whether they are there. */
  readonly attention: Attention
  /**
   * The moment that whoever asks now means, on the clock of the page in milliseconds: the end of the tick that runs, the
   * displayed frame that is drawn, or the click that is handled. `since` is how many seconds that is after the last tick.
   */
  readonly moment: () => { readonly time: number; readonly since: number }
  /** Open a session that lives as long as the node. */
  readonly hold: (node: Live, child: unknown, live: unknown) => unknown
  /** Told when a change to the tree is done. */
  readonly settled: () => void
}

/** The control of a page that has the focus. */
export interface Focus {
  readonly node: Live
  /** The player whose keys it hears. Without one it is everybody. */
  readonly player: string | undefined
  /** The node that the focus stays in, if one holds it. */
  readonly scope: Live | undefined
  /** The actions that the control takes, and those that move the focus in `scope`. */
  readonly uses: ReadonlySet<string>
  readonly moves: ReadonlySet<string>
}

export class Tree {
  root!: Live
  tick = 0
  dt: number
  next = 1
  random: number
  players: readonly Placed[] = []
  /** What the signals of the last tick said. */
  echoes: Echo[] = []
  readonly services: Context.Context<never>
  readonly page: Page | undefined
  readonly copy: boolean
  readonly part: boolean
  /** Whether what the servers of this tree hold goes with its nodes. It does when they took each step, here or in the tree that this one copies. */
  readonly steps: boolean
  /**
   * For each class that had a member of a group here, whether its nodes say `Known.only`. Only `make` tells. A tree that has
   * only a part of the game knows that of what it had, and so it gives away nothing about the rest. A game that cannot keep
   * anything from a player has none of this.
   */
  readonly hides: Map<string, boolean> | undefined
  readonly globals: ReadonlySet<string>
  readonly actions: Start["actions"]
  readonly plays: Tags
  readonly solo: boolean
  private readonly sourceOf: Start["sourceOf"]
  private readonly source: Source
  /** The id of the nearest node that is being made and that can be made again alone. */
  maker: number | undefined
  /** The id of the member that is about to be made again. */
  private known: number | undefined
  /** The geometry of a commit, while that is read from JSON. */
  private shelf: Shelf | undefined
  readonly dice: typeof Random.Random.Service
  /** Whether something of this tree runs. */
  busy = false
  spent: Routing["spent"] = nobody
  routing: Routing | undefined
  readonly byId = new Map<number, Live>()
  /** The nodes of a page that ended in this tick. A picture that is on its way from the last one still finds them. */
  private readonly ended = new Map<number, Live>()
  /** What runs at the end of a tick, after every process and server has moved something, such as the cameras of a page. */
  readonly late = new Set<{ readonly node: Live; readonly step: Run }>()
  readonly servers = new Map<string, Server>()
  /** What a player does and what enters from outside, by name. */
  readonly channels = new Map<string, Channel>()
  beat: (Beat & Done) | undefined
  /** The commit this tree is at. Nothing, while it is ahead of one. */
  at: View<unknown> | undefined
  reading = false
  running: Live | undefined
  depth = 0
  /** Counts what a node connects, so that its handlers keep their order. */
  seq = 0
  /** Whether any node ever was a control, so that there is something to lay out. */
  controls = false
  focus: Focus | undefined
  /** What a page lacks of what its room told it of. */
  lacks: Lacks = nothing
  /** Whether nodes are made again for a commit. What a node does once, when it is new, has happened already. */
  restoring = false
  /** How many nodes are being made, each inside the one before. */
  making = 0
  /** Set while signals are connected: the one node whose state is in reach, or null for none. */
  wiring: Live | null | undefined
  private readonly waiting: (() => Run)[] = []
  private order: readonly Live[] | undefined
  private held: readonly (Capture & { readonly node: Live })[] | undefined
  private tended: readonly Live[] | undefined
  /** Those that have ended and that their parent still holds. */
  private stays: ReadonlyMap<number, Live> | undefined
  private wound: readonly Live[] | undefined
  private revealing: readonly Live[] | undefined
  /** The node of which something runs that goes with the time around it. */
  apart: Live | undefined
  private driving: readonly (Drive & { readonly node: Live })[] | undefined
  private doomed: Live[] = []
  /** What takes back the changes of this tick, the last one last. Only a tick that `undoes` has it. */
  journal: (() => void)[] | undefined
  /** Whether what runs now met something that it {@link lack}s, and so will be taken back. */
  lacked = false
  /** A second tree of the same game, for whoever looks at a commit this tree is no longer at. */
  private other: Tree | undefined

  constructor(readonly given: Context.Context<never>, options: Start) {
    this.dt = options.dt
    this.tick = options.tick
    this.random = options.random
    this.page = options.page
    this.copy = options.copy ?? false
    this.part = options.part ?? false
    this.steps = options.steps ?? true
    this.hides = options.hides
    this.globals = options.globals ?? new Set()
    this.actions = options.actions
    this.plays = options.plays ?? new Set<string>()
    this.solo = options.solo ?? false
    this.sourceOf = options.sourceOf
    this.source = options.sourceOf(this)
    this.dice = this.chance()
    this.services = Context.mergeAll(
      given,
      // A page has the time and the chance of its machine.
      ...options.page ? [] : [Context.make(Random.Random, this.dice), Context.make(Clock.Clock, this.clock())],
      // A tick is one piece of work. It never makes room for others, however long it is.
      Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
      Context.make(Scheduler.PreventSchedulerYield, true)
    )
  }

  /** The random numbers of the match. They are part of its state, so every machine and every replay draws the same. */
  private chance(): typeof Random.Random.Service {
    const next = () => {
      if (this.reading) throw new TypeError("A view that draws from the match's random numbers would change the match")
      this.gamble()
      return this.source.draw()
    }
    return {
      nextDoubleUnsafe: next,
      nextIntUnsafe: () => Math.floor(next() * (2 * Number.MAX_SAFE_INTEGER + 1)) + Number.MIN_SAFE_INTEGER
    }
  }

  /**
   * Give up on something that nobody can say here. It is the only way to do so for what the types do not show. A rule that
   * runs ahead of its room waits for the room then, whatever its author does with the error. A confirmed read gives nothing.
   */
  lack(): never {
    if (this.journal) this.lacked = true
    throw unknown
  }

  /**
   * A page that runs ahead cannot know what its room draws. What a `make` draws is sent later with the state of the node, so
   * there any number will do.
   */
  private gamble() {
    if (this.predicting) this.lack()
  }
  /** Whether what asks now is a rule that runs ahead of its room, and not somebody who looks at the page. */
  get predicting(): boolean { return this.journal !== undefined && this.making === 0 }
  /** Whether what asks now has no use for an answer that is only the best one here: such a rule, or whoever wants what is confirmed. */
  get exact(): boolean { return this.predicting || this.agreed !== false }
  /** Where this tree lacks something. */
  get missing(): readonly Area[] { return this.lacks.areas }
  /** The same, for a question about a place. Whoever looks at a page takes what is drawn there. */
  get unsure(): readonly Area[] { return this.exact ? this.missing : nothing.areas }
  /**
   * Whether what asks now has no use for an answer without the nodes of a class, or without those that have a part, while
   * some of them are held back. Without a name it is about every node.
   */
  short(name?: string): boolean {
    const { lacks } = this
    return lacks !== nothing && this.exact && (name === undefined ? lacks.classes.size > 0 : lacks.classes.has(name))
  }
  /** Say that an answer needs all of them. That there is none is such an answer as well, and so is which one is the first. */
  needs(name?: string) {
    if (this.short(name)) this.lack()
  }
  /** A value of a cell, or the last whole one in place of one that is late. */
  whole(value: unknown): unknown {
    const { lacks: { values } } = this
    return values.has(value) ? values.get(value) : value
  }
  /** What somebody who asks gets for a value of a cell. Every read of a cell ends here. */
  answer(value: unknown): unknown {
    const { lacks } = this
    if (lacks === nothing || !lacks.values.has(value)) return value
    return this.exact ? this.lack() : lacks.values.get(value)
  }

  /** Draws of their own for a key of a node, which begin anew in each tick. */
  stream(node: Live, key: string): () => number {
    this.gamble()
    return this.source.stream(node, key)
  }

  /** Whether a node that joined later has a greater id. */
  get ordered(): boolean { return this.source.ordered }
  /** Which of several nodes goes first: the one with the lowest number. Everybody may know it. It can change with each tick, so ask in `make` and keep it. */
  rank(node: Live, key: string): number {
    this.gamble()
    return this.source.rank(node, key)
  }

  /** Run `back` if the rule that runs now is taken back. Where no rule ever is, this does nothing. */
  undoing(back: () => void) {
    this.journal?.push(back)
  }

  /** The id of a node that is about to be made. */
  private identify(parent: Live | undefined): number {
    const { known } = this
    if (parent?.join) this.known = undefined
    return this.source.identify(parent, known)
  }

  /** Time as the match counts it. The clock of the machine would differ between two peers. */
  private clock(): Clock.Clock {
    const millis = () => Math.round(this.tick * this.dt * 1000)
    const nanos = () => BigInt(Math.round(this.tick * this.dt * 1e9))
    return {
      currentTimeMillisUnsafe: millis, currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: nanos, currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: nanos, monotonicTimeNanos: Effect.sync(nanos),
      sleep: () => Effect.die(new TypeError(waits))
    }
  }

  /** Run to the end, now. */
  now<A>(effect: Run<A>): A {
    const outer = this.busy
    this.busy = true
    try {
      const exit = Effect.runSyncExitWith(this.services as Context.Context<any>)(effect)
      if (Exit.isSuccess(exit)) return exit.value
      const { running } = this, error = Cause.squash(exit.cause)
      this.running = undefined
      this.depth = 0
      throw Cause.isAsyncFiberError(error) && running
        ? new NodeFailed({ node: pathOf(running), cause: new TypeError(this.page ? pageWaits : waits) }) : error
    } finally {
      this.busy = outer
      if (!outer) this.guess = false
      if (!outer && !this.reading && this.page) {
        // A page changes between two ticks as well. What that freed is over before anything else goes on.
        this.bury()
        this.page.settled()
      }
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Making and ending nodes
  // -------------------------------------------------------------------------------------------------------------------

  mount(kind: Kind, name: string, props: unknown, parent: Live | undefined, whose?: Owner | Sitter): Run<Live> {
    // A member joins from a handler, or once more after a rollback. What it is given is what its group was.
    const given = !parent ? Effect.succeed(this.services) : parent.join ? Effect.succeed(parent.services) : Effect.context<never>()
    return Effect.flatMap(given, around => {
      const services = whose ? Context.merge(around, about(whose)) : around
      if (this.reading) throw new TypeError("A view cannot add nodes")
      if (!this.busy) return Effect.sync(() => this.now(this.mount(kind, name, props, parent, whose)))
      if (parent?.shape) touch(parent)
      // Only a node that is saved with its props needs them to be data. A `make` may hand one child another one.
      const saved = !parent || parent.join !== undefined
      if (saved && !this.page && !kind.props) onlyData(kind, props)
      const id = this.identify(parent), { maker, making } = this, waiting = this.waiting.length
      const node = new Live(
        this, kind, name, this.page || !saved ? props : freeze(props), parent, id, this.next++,
        saved ? Object.freeze({ tick: this.tick, random: this.random }) : undefined, services,
        // Only a game is saved, so only there has the commit to say whose it is.
        whose && !("seat" in whose) ? whose : undefined
      )
      if (parent) {
        parent.children.push(node)
        if (parent.join && maker !== undefined && unitOf(parent).id === maker) (parent.made ??= []).push(id)
      } else this.root = node
      this.byId.set(node.id, node)
      this.order = undefined
      this.journal?.push(() => this.end(node, true))
      this.making++
      if (saved) this.maker = id
      const context = Context.mergeAll(
        services as Context.Context<any>, Context.make(Current, node), Context.make(Making, node),
        Context.make(Into, node), Context.make(Wiring, { owner: node })
      )
      const make = Effect.provideContext(Effect.suspend(() => kind.make(node.props)), context)
      // A mode is written inside a node, whose state has moved on when the mode is made again.
      const made = kind.mode ? this.connecting(node, make) : make
      const failed = (cause: Cause.Cause<never>) => {
        // Whoever spawned it can go on, and then the game is as if nobody had.
        this.end(node, true)
        if (parent?.made) parent.made = parent.made.filter(it => it !== id)
        this.waiting.length = waiting
        this.making = making
        this.maker = maker
        return blame(node, cause)
      }
      return Effect.flatMap(Effect.catchCause(made, failed), shape => {
        node.shape = { of: shape }
        this.maker = maker
        if (this.hides && parent?.join) noted(node, this.hides)
        // Nothing joins a node that has ended, but whoever asked for it still gets what it offers.
        if (parent?.freed) this.free(node)
        // What waits for the nodes above waits until the last of them is made.
        return Effect.as(--this.making === 0 ? this.wake() : Effect.void, node)
      })
    })
  }

  /**
   * Run what connects signals. It runs again whenever a node is made again, when the rest of the game has moved on, so
   * it reaches no more than the node it is for.
   */
  connecting(owner: Live | null, run: Run): Run {
    if (this.page) return run
    return Effect.suspend(() => {
      const before = this.wiring
      this.wiring = owner
      return Effect.ensuring(run, Effect.sync(() => { this.wiring = before }))
    })
  }

  /** What takes back all that is done from here on, on a page that runs ahead of its room. */
  mark(): (() => void) | undefined {
    const { journal, making, maker, echoes: { length: said } } = this
    if (!journal) return undefined
    const from = journal.length, waiting = [...this.waiting]
    return () => {
      for (const undo of journal.splice(from).reverse()) undo()
      this.echoes.length = said
      // Some of what waited may have run meanwhile, and was taken back with the rest.
      this.waiting.splice(0, this.waiting.length, ...waiting)
      this.making = making
      this.maker = maker
      this.known = undefined
    }
  }

  /** Run once every node that is being made is ready, which is at once when none is. */
  later(run: () => Run): Run {
    this.waiting.push(run)
    return this.making === 0 ? this.wake() : Effect.void
  }

  private wake(): Run {
    return Effect.whileLoop({
      while: () => this.waiting.length > 0, body: () => this.waiting.shift()!(), step: () => {}
    })
  }

  /** The node and all below it hear nothing more. They leave the tree when the tick is over. */
  free(node: Live) {
    if (node.freed) return
    if (!node.parent) throw new TypeError(`${pathOf(node)} is the root of the game, and a game without it is over`)
    // A node can end in its own `make`, which may not change its group. That was touched when the node joined it.
    if (this.making === 0 || this.maker !== node.id || this.wiring !== undefined) touch(node.parent)
    this.order = undefined
    const part = (at: Live) => {
      if (at.freed) return
      at.parting?.forEach(last => last())
      at.children.forEach(part)
    }
    if (this.page) part(node)
    const ended: Live[] = []
    const mark = (at: Live) => {
      if (!at.freed) ended.push(at)
      at.freed = true
      at.touched = true
      at.children.forEach(mark)
    }
    mark(node)
    this.doomed.push(node)
    this.journal?.push(() => {
      for (const at of ended) at.freed = false
      this.doomed = this.doomed.filter(it => it !== node)
      this.order = undefined
    })
  }

  /** End every node, the last ones first. Only a page is closed. */
  close() {
    this.end(this.root)
  }

  private bury() {
    // What a node leaves behind may free another one.
    for (let node = this.doomed.shift(); node; node = this.doomed.shift()) this.end(node)
  }

  /** Keep what a signal of a game said, until the commit of this tick takes it. Only a tick is heard outside. */
  echo({ node, at }: NonNullable<Channel["of"]>, value: unknown) {
    if (this.beat && !this.page) this.echoes.push({ tick: this.tick, by: node.id, born: bornOf(node), at, value })
  }

  /** Forget a node. One that its parent always adds stays there, freed, because the parent still holds what it offers. */
  private end(node: Live, gone = node.parent?.join !== undefined) {
    const close = (at: Live, gone: boolean) => {
      for (const child of at.children) close(child, gone || at.join !== undefined)
      at.freed = true
      at.gone = gone && !this.page
      for (const undo of at.undo.splice(0)) undo()
      if (this.byId.get(at.id) !== at) return
      this.byId.delete(at.id)
      if (this.page && this.beat) this.ended.set(at.id, at)
    }
    close(node, gone)
    this.order = undefined
    if (node.parent?.join) node.parent.children = node.parent.children.filter(it => it !== node)
  }

  /** Whether a node is there, or was at the last tick when a page is asked for that. */
  has(node: Live): boolean {
    return !node.freed || this.earlier && this.ended.has(node.id)
  }
  /** The node with this number, if it is there. One that is held back has none here, so what is not found can be any of those, or with a `type` any of that class. */
  find(id: number, type?: string): Live | undefined {
    const node = this.byId.get(id) ?? this.ended.get(id)
    if (node && this.has(node)) return node
    this.needs(type)
    return undefined
  }

  /** The node with this number in a commit of this tree. One that `make` adds is still there when it has ended. */
  holding(id: number): Live | undefined {
    const node = this.byId.get(id)
    if (node) return node
    if (!this.order || !this.stays) {
      this.nodes()
      this.stays = new Map(Array.from(held(this.root)).filter(it => it.freed).map(it => [it.id, it]))
    }
    return this.stays.get(id)
  }

  /** Put the members of a group in another order. */
  arrange(group: Live, by: (a: Live, b: Live) => number) {
    group.children.sort(by)
    this.order = undefined
  }

  /** Every node, each before those below it and in the order they were added. */
  nodes(): readonly Live[] {
    if (this.order) return this.order
    this.held = this.tended = this.driving = this.wound = this.revealing = this.stays = undefined
    const order: Live[] = []
    const visit = (at: Live) => {
      if (at.freed) return
      order.push(at)
      at.children.forEach(visit)
    }
    visit(this.root)
    return this.order = order
  }

  /** What is held back, by whom. */
  captors(): readonly (Capture & { readonly node: Live })[] {
    if (this.order && this.held) return this.held
    return this.held = this.nodes().flatMap(node => node.captures.map(one => ({ ...one, node: actor(node) })))
  }

  /** The groups that keep a branch for a player. */
  private tenders(): readonly Live[] {
    if (this.order && this.tended) return this.tended
    return this.tended = this.nodes().filter(node => node.tend !== undefined)
  }

  /** The nodes with a clock of their own, each before those below it. */
  private clocks(): readonly Live[] {
    if (this.order && this.wound) return this.wound
    return this.wound = this.nodes().filter(node => node.scaled !== undefined)
  }

  /** The nodes that work something out after each tick, in tree order. */
  private revealers(): readonly Live[] {
    if (this.order && this.revealing) return this.revealing
    return this.revealing = this.nodes().filter(node => node.reveals.length > 0)
  }

  /** Run something that may read the game and not change it. */
  asking<A>(run: Run<A>): Run<A> {
    return Effect.suspend(() => {
      const { reading } = this
      this.reading = true
      return Effect.ensuring(run, Effect.sync(() => { this.reading = reading }))
    })
  }

  /**
   * Let the clock of a node go on by this tick. How fast it goes is asked before anything happens in the tick, so it is
   * the same for all of it. Whatever is around the node has gone on by then.
   */
  private wind(node: Live): Run {
    const { cell, scales } = node.scaled!
    const read = within(node, () => {
      const around = timeAround(node).pace
      let scale = 1
      return this.asking(Effect.map(
        Effect.forEach(scales, one => Effect.map(one, by => { scale *= by }), { discard: true }), () => paceAt(around, scale)
      ))
    })
    return Effect.map(read, pace => {
      const was = node.cells[cell] as Kept
      mark(node, cell, this.learned)
      if (pace === undefined || pace === was.pace) return
      const since = this.tick - 1
      touch(node)
      node.cells[cell] = Object.freeze({ at: clockAt(was, since), since, pace })
    })
  }

  /** The bots, in the order in which they joined. */
  private bots() {
    if (this.order && this.driving) return this.driving
    return this.driving = this.nodes().filter(node => node.drives.length > 0).toSorted((a, b) => a.seq - b.seq)
      .flatMap(node => node.drives.map(one => ({ ...one, node })))
  }

  /**
   * Let the bots do what they do in this tick. They see the match as the last tick left it, with who is here now, and
   * `Input.read` tells them what the devices of a player say. So all of them can be asked before anything happens.
   */
  private think(sent: Readonly<Record<string, Frame>>, { works, read, downs }: Beat): Run<{ readonly frames: Readonly<Record<string, Frame>>; readonly done: Done }> {
    return Effect.gen({ self: this }, function*() {
      const said = [], lost = new Set<string>()
      for (const { node, down, think, player = this.players[0]?.id } of this.bots()) {
        // The branch of somebody who has left ends in this tick.
        if (player === undefined || !this.players.some(({ id }) => id === player)) continue
        if (works?.(player) === false) continue
        const cell = node.cells[down.at] as readonly string[] | typeof unseen, thought = yield* within(node, () => Effect.map(think, of => ({ of })))
        // What it asked for is not known here, and so neither is what it does.
        if (works && !thought) {
          lost.add(player)
          continue
        }
        const doing = (thought ?? undefined)?.of
        // Nobody is told which buttons a bot held. A page knows it of the ticks that it ran, and before those it takes none
        // for a press.
        const was = cell !== unseen ? cell as readonly string[] : downs?.at(botOf(node, down), this.tick - 1) ?? Object.keys(doing ?? {})
        said.push({ node, down, player, was, doing, hidden: cell === unseen })
      }
      const { frames, down } = driven(sent, said)
      for (const [i, { node, down: cell, was, hidden }] of said.entries()) {
        const now = down[i]!
        if (hidden) {
          downs?.keep(botOf(node, cell), this.tick, now)
          continue
        }
        if (!node.freed && (now.length !== was.length || now.some((action, at) => action !== was[at]))) yield* cell.set(now)
      }
      if (lost.size === 0) return { frames, done: read(frames) }
      const left = Object.fromEntries(Object.entries(frames).filter(([player]) => !lost.has(player))), done = read(left)
      return { frames: left, done: { ...done, level: (player: string, action: string) => {
        return lost.has(player) ? undefined : done.level(player, action)
      } } }
    })
  }

  /** Whether somebody in or below a node waits for this player to press a button. */
  waits(node: Live, player: string, action: string) {
    const { focus } = this
    if (focus && (focus.node === node && focus.uses.has(action) || focus.scope === node && focus.moves.has(action))) return true
    return [player, undefined].some(whose => this.channels.get(did(action, whose))?.heardIn(node) === true)
  }

  /** Where an action of a player stands for a node on this tick. Nothing when nobody can say that here. */
  stands(node: Live, player: string, action: string): number | undefined {
    const hears = this.hears(node, player, action)
    this.beat?.asked?.(node, player, action, hears)
    return hears ? this.beat!.level(player, action) : 0
  }
  /** The same for a rule that cannot go on without it. */
  level(node: Live, player: string, action: string): number {
    return this.stands(node, player, action) ?? this.lack()
  }

  /** Whether an action of a player reaches a node on this tick. */
  hears(node: Live, player: string, action: string) {
    return this.routing?.hears(node, player, action) !== false
  }

  /** What a player does with an action or tells with a message, for whoever listens to that player, or to everybody. */
  did(action: string, player?: string): Channel {
    return this.channel(did(action, player))
  }

  channel(name: string): Channel {
    let found = this.channels.get(name)
    if (!found) this.channels.set(name, found = new Channel())
    return found
  }

  // -------------------------------------------------------------------------------------------------------------------
  // One tick
  // -------------------------------------------------------------------------------------------------------------------

  /**
   * Clocks go on. Bots work their controls. Players leave, their branches end, new players get theirs, and players join.
   * Then messages and presses arrive, then timers, then every node, then the servers. What joins or starts during a tick
   * has its first turn in the next one, whatever it was that added it. What nodes reveal of what they hide is worked out last.
   */
  run(beat: Beat, mail: Run) {
    this.tick = beat.tick
    this.source.begin()
    this.echoes = []
    this.ended.clear()
    const { players, timer } = beat, before = this.players
    this.players = players
    const missing = (all: readonly Placed[], from: readonly Placed[]) =>
      from === all ? [] : all.filter(({ id }) => !from.some(other => other.id === id)).map(({ id, slot }) => Object.freeze({ id, slot }))
    const gone = missing(before, players), came = missing(players, before)
    // The frame of somebody who is not in the match says nothing, so it must not leave a held button in the commit either.
    const sent = Object.fromEntries(players.flatMap(({ id }) => beat.frames[id] ? [[id, beat.frames[id]]] : []))
    let done = beat.read(sent), routing = this.routing = route(this, sent, this.spent, this.globals)
    this.beat = { ...beat, ...done }
    const there = this.nodes(), tenders = this.tenders(), clocks = this.clocks(), running: (readonly [Live, Clocked, NonNullable<Countdown>])[] = []
    for (const node of there) for (const timer of node.timers) {
      const now = node.cells[timer.cell] as Countdown | typeof unseen
      if (now && now !== unseen) running.push([node, timer, now as NonNullable<Countdown>])
    }
    this.journal = beat.undoes ? [] : undefined
    this.lacked = false
    try {
      this.now(Effect.gen({ self: this }, function*() {
        for (const node of clocks) yield* this.wind(node)
        if (this.bots().length > 0) {
          const thought = yield* this.think(sent, beat)
          done = thought.done
          routing = this.routing = route(this, thought.frames, this.spent, this.globals)
          this.beat = { ...beat, ...done }
        }
        this.spent = routing.spent
        beat.done?.(done)
        // Whoever hears that somebody left can still ask what they had.
        for (const player of gone) yield* this.channel("left").tell(player)
        for (const group of tenders) if (!group.freed) yield* group.tend!(players)
        for (const player of came) yield* this.channel("joined").tell(player)
        yield* mail
        for (const [at, { player, action, data }] of done.events.entries()) {
          const may = (node: Live) => routing.hears(node, player, action)
          yield* this.did(action, player).tell(data, may)
          // Players at one machine may share a key. Whoever hears anybody on a page hears that press once.
          const shared = this.page
            ? done.events.slice(0, at).filter(it => it.action === action).map(it => it.player) : []
          yield* this.did(action).tell({ player, data }, node =>
            may(node) && !shared.some(other => routing.hears(node, other, action)))
        }
        for (const [node, timer, now] of running) {
          const due = this.count(node, timer, now)
          if (due) yield* due
        }
        for (const node of there) {
          if (node.processes.length === 0) continue
          const started = timer?.now()
          for (const process of node.processes) yield* within(node, () => process)
          timer?.system(node.kind.key, "process", started!, timer.now())
        }
        for (const [name, { step }] of this.serving()) {
          const started = timer?.now()
          yield* step
          timer?.system(name, "after", started!, timer.now())
        }
        for (const { node, step } of this.late) if (!node.freed) yield* within(node, () => step)
        // What is revealed can come from what is not known here, or not all of. So a tick on a part of the game leaves it as it was.
        if (!this.journal) for (const node of this.revealers()) for (const reveal of node.reveals) yield* within(node, () => reveal)
      }))
      this.bury()
    } finally {
      this.beat = undefined
      this.journal = undefined
    }
  }

  /** Let a timer go on by this tick. It gives what is to run when it is due. */
  private count(node: Live, { cell, run, time }: Clocked, now: NonNullable<Countdown>): Run | undefined {
    // One that was stopped, or started over since the tick began, is another countdown.
    if (node.freed || node.cells[cell] !== now) return undefined
    const { pace } = time, { left, every } = now
    if (pace === 0) return undefined
    touch(node)
    if (left > pace) {
      write(node, cell, { every, left: exact(left - pace) })
      return undefined
    }
    /** It was due this long ago. Where time goes fast, that can be long enough for the next turns too. */
    const due = (ago: number): Run => {
      const next = every > 0 ? { every, left: ago < every ? exact(every - ago) : every } : null
      write(node, cell, next)
      const told = within(node, () => {
        recall(node, cell)
        return run
      })
      if (every === 0 || ago < every) return told
      return Effect.andThen(told, Effect.suspend(() => node.freed || node.cells[cell] !== next ? Effect.void : due(exact(ago - every))))
    }
    return due(exact(pace - left))
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Commits
  // -------------------------------------------------------------------------------------------------------------------

  /** Stands for the commit of a page, which has none. It is always at its newest tick. */
  readonly image = Object.freeze({}) as Image
  /** How far the display is from the last tick to this one, while a page is drawn. Between two frames it shows this one. */
  alpha = 1
  /** The surface that is drawn right now. */
  screen: Screen | undefined
  /** The element that the page has for a node on that surface, if its canvas holds it. */
  elements: ((node: Live) => HTMLElement | undefined) | undefined
  /** The earlier commits that a development tool wants drawn, by the path of their session, while a page is drawn. */
  past: ReadonlyMap<string, State> | undefined
  /** Whether a page is asked for what it showed at the last tick. */
  earlier = false
  /**
   * Whether a page is asked for what every machine agrees on, and not for what it predicts. For `"last"` a game node that is
   * gone answers too, as it was in the last such tick that had it.
   */
  agreed: boolean | "last" = false
  /** Whether what runs right now follows from a prediction. What it sets, adds and tells on the page does so too. */
  guess = false
  /** Whether what `within` ran last did. */
  learned = false
  /**
   * What runs right now has asked for something predicted. While a node is made that says how the node is, and not what it
   * does, so it does not count.
   */
  suspect() {
    if (this.busy && !this.agreed && this.making === 0) this.guess = true
  }
  /** Run something because of a prediction. */
  guessing(run: Run): Run {
    return Effect.suspend(() => {
      const before = this.guess
      this.guess = true
      return Effect.ensuring(run, Effect.sync(() => { this.guess = before }))
    })
  }

  /** The servers in use, in an order that does not depend on which one was needed first. */
  private serving() {
    for (const [name, { idle }] of this.servers) if (idle()) this.servers.delete(name)
    return [...this.servers].sort(([a], [b]) => byText(a, b))
  }

  private saved(node: Live): Saved {
    if (!node.touched && node.last) return node.last
    node.touched = false
    return node.last = Object.freeze({
      ...numbersOf(node), type: node.kind.key, name: node.name, props: node.props, cells: Object.freeze([...node.cells]),
      children: Object.freeze(kept(node).map(child => this.saved(child))), ...(node.born && { born: node.born }), ...(node.owner && { owner: node.owner }), ...(node.freed && { freed: true })
    })
  }

  save(): Image {
    const { tick, dt, next, random, players, spent } = this
    return Object.freeze({
      tick, dt, next, random, players, ...(spent !== nobody && { spent }), root: this.saved(this.root),
      servers: Object.freeze(Object.fromEntries(this.serving().map(([name, { value }]) => [name, value])))
    })
  }

  /**
   * Go to another commit of this game. Only what differs from where the tree stands is touched. With `decode` the commit
   * is JSON, and the tree has just been opened for it. `shelf` has the geometry that came along, if the JSON names any.
   */
  restore(image: Image, decode = false, shelf?: Shelf) {
    this.beat = undefined
    this.doomed = []
    this.waiting.length = 0
    this.making = 0
    this.maker = this.known = undefined
    this.source.begin()
    this.wiring = undefined
    this.running = undefined
    this.depth = 0
    this.reading = false
    this.apart = undefined
    this.restoring = true
    this.shelf = shelf
    try {
      if (decode || this.fits(this.root, image.root)) this.put(this.root, image.root, decode)
      else this.now(this.again(undefined, this.root, image.root, false))
      if (shelf) {
        // Every node is made by now, and the solver needs all of it.
        for (const { gives } of held(this.root)) for (const geometry of gives) shelf.give(geometry)
        for (const [name, value] of Object.entries(image.servers)) shelf.hang(value, name)
        shelf.whole()
      }
    } finally {
      this.restoring = false
      this.shelf = undefined
    }
    for (const [name, server] of this.servers) {
      const value = image.servers[name]
      server.value = value === undefined ? server.initial() : decode ? server.codec.decode(value, this.services) : value
    }
    const unknown = Object.keys(image.servers).find(name => !this.servers.has(name))
    // A part may have none of the nodes that use it.
    if (unknown !== undefined && !this.part) throw new TypeError(`Nothing in this game uses ${unknown}`)
    this.tick = image.tick
    this.dt = image.dt
    this.next = image.next
    this.random = image.random
    this.players = image.players
    this.spent = image.spent ?? nobody
    this.routing = undefined
    this.order = undefined
  }

  /** Whether a node can become what was saved by taking its values, without being made again. */
  private fits(node: Live, saved: Saved): boolean {
    if (node.last === saved && !node.touched) return true
    if (node.freed && !saved.freed || !this.same(node, saved, false)) return false
    if (node.join) return true // Members are compared one by one.
    return saved.children.every(child => {
      const own = node.children.find(it => it.name === child.name)
      return own !== undefined && this.fits(own, child)
    })
  }

  /**
   * Whether a node is the one that was saved. In another history the same number, and even the same props, can belong to
   * a node that joined at another time. With the same birth and equal props `make` gives the same node, even when it
   * wrote the props down anew.
   */
  private same(node: Live, saved: Saved, decode: boolean): boolean {
    if (node.id !== saved.id || node.kind.key !== saved.type) return false
    if (node.born?.tick !== saved.born?.tick || node.born?.random !== saved.born?.random) return false
    if (node.owner?.id !== saved.owner?.id || node.owner?.slot !== saved.owner?.slot) return false
    if (!node.parent?.join || node.props === saved.props) return true
    const codec = node.kind.props && jsonOf(node.kind.props), write = (props: unknown) => textOf(codec ? codec.encode(props) : plain(props))
    return write(node.props) === (decode ? textOf(saved.props) : write(saved.props))
  }

  /** Make a node a second time, exactly as the first time, then give it what was saved. */
  private again(parent: Live | undefined, old: Live | undefined, saved: Saved, decode: boolean): Run<Live> {
    if (old) this.end(old, true)
    this.next = seqOf(saved)
    this.known = parent && saved.id
    this.tick = saved.born!.tick
    this.random = saved.born!.random
    const kind = old?.kind ?? parent!.kind.of
    const codec = kind?.props
    // Its `make` may read them, so what they name has to be there now.
    if (this.shelf && parent) this.shelf.equip(saved.props, `${pathOf(parent)}/${saved.name}`)
    const props = decode && codec ? jsonOf(codec).decode(saved.props) : saved.props
    const made = parent ? parent.join!(props, saved.owner && Object.freeze(saved.owner))
      : this.mount(kind!, saved.name, props, undefined)
    return Effect.map(made, node => {
      if (!decode && !this.fits(node, saved)) throw new TypeError(`${pathOf(node)} is made in another way than it was`)
      this.put(node, saved, decode)
      return node
    })
  }

  private put(node: Live, saved: Saved, decode: boolean) {
    if (node.last === saved && !node.touched) return
    if (node.kind.key !== saved.type) throw new TypeError(`Expected ${node.kind.key} at ${pathOf(node)}, found ${saved.type}`)
    if (node.cells.length !== saved.cells.length) throw new TypeError(`${pathOf(node)} keeps other state than was saved`)
    if (node.id !== saved.id) throw new TypeError(`${pathOf(node)} is made in another way than it was`)
    // In a game with `authority: "server"` the same node can join earlier or later in another history.
    node.seq = seqOf(saved)
    node.cells = saved.cells.map((value, i) => {
      if (!decode) return value
      // Numbers that are not there yet come with the `make` of some node.
      this.shelf?.hang(value, pathOf(node))
      const codec = node.codecs[i]
      return codec ? codec.decode(value, this.services) : freeze(value)
    })
    if (node.join) this.members(node, saved, decode)
    else {
      // `make` adds the same children in the same order every time, and a commit holds all of them.
      if (saved.children.length !== node.children.length || node.children.some((own, i) => own.name !== saved.children[i]!.name)) {
        const extra = saved.children.find(child => !node.children.some(own => own.name === child.name))
        throw new TypeError(`${pathOf(node)} has ${extra ? `no ${extra.name}` : "other children than were saved"}`)
      }
      node.children.forEach((own, i) => this.put(own, saved.children[i]!, decode))
    }
    if (saved.freed && !node.freed) this.end(node)
    node.touched = decode
    node.last = decode ? undefined : saved
  }

  private members(group: Live, saved: Saved, decode: boolean) {
    if (saved.children.some(it => it.freed)) throw new TypeError(`${pathOf(group)} holds a member that has ended`)
    const had = new Map(group.children.map(it => [it.id, it]))
    const kept = saved.children.map(member => {
      const own = had.get(member.id)
      // A member that `make` spawned is there already, and whoever spawned it keeps what it offers.
      if (own && (decode ? !own.freed && this.same(own, member, true) : this.fits(own, member))) {
        had.delete(member.id)
        this.put(own, member, decode)
        return own
      }
      return member
    })
    for (const old of had.values()) this.end(old)
    group.children = kept.map(one => one instanceof Live ? one : this.now(this.again(group, undefined, one, decode)))
  }

  /** The commit as JSON. Only the tree that is at it knows how each cell is written. */
  encode(): Image {
    const write = (path: string, codec: Codec | undefined, value: unknown) => {
      try {
        return codec ? codec.encode(value) : plain(value)
      } catch (cause) {
        throw new NodeFailed({ node: path, cause })
      }
    }
    const image = (node: Live): Saved => ({
      ...numbersOf(node), type: node.kind.key, name: node.name,
      props: node.parent && !node.parent.join ? null
        : write(pathOf(node), node.kind.props && jsonOf(node.kind.props), node.props),
      cells: node.cells.map((value, i) => write(pathOf(node), node.codecs[i], value)),
      children: kept(node).map(image), ...(node.born && { born: node.born }), ...(node.owner && { owner: node.owner }), ...(node.freed && { freed: true })
    })
    const { tick, dt, next, random, players, spent } = this
    return {
      tick, dt, next, random, players, ...(spent !== nobody && { spent }), root: image(this.root),
      servers: Object.fromEntries(this.serving().map(([name, { codec, value }]) => [name, write(name, codec, value)]))
    }
  }

  /**
   * The geometry that has to come along with this commit, which `encode` wrote. What a `make` gives stays out, because the
   * nodes are made again. But the props of a node are read before its `make` runs, so theirs comes along in any case.
   */
  geometry({ root, servers }: Image): readonly Geometry[] {
    const early = new Map<string, Geometry>(), late = new Map<string, Geometry>(), given = new Set<string>(), bare = new Map<string, string>()
    const collect = (value: unknown, into: Map<string, Geometry>, node: string) => {
      for (const one of namedIn(value)) for (const [name, geometry] of eachIn(one)) {
        if (geometry?.found) into.set(name, geometry)
        else bare.set(name, node)
      }
    }
    const visit = (node: Live, saved: Saved) => {
      for (const { name } of node.gives) given.add(name)
      collect(saved.props, early, pathOf(node))
      collect(saved.cells, late, pathOf(node))
      kept(node).forEach((child, i) => visit(child, saved.children[i]!))
    }
    visit(this.root, root)
    for (const [name, value] of Object.entries(servers)) collect(value, late, name)
    for (const [name, node] of bare) {
      if (early.has(name) || late.has(name) || given.has(name)) continue
      throw new NodeFailed({ node, cause: new TypeError(`Nobody has the numbers of the geometry ${name}. Keep the mesh that Shape.mesh returns, and no copy of its fields`) })
    }
    return [...early.values(), ...[...late.values()].filter(({ name }) => !early.has(name) && !given.has(name))]
  }

  // What follows takes a part of a game on by what its room tells of it. No rule of the game runs for that.

  /** Go on to another tick. */
  turn(tick: number, players: readonly Placed[]) {
    this.at = undefined
    this.tick = tick
    this.random = 0
    this.players = players
    this.order = undefined
    this.source.begin()
  }

  /**
   * Make a node that joins a group, with all that its `make` adds. `seq` says which of all nodes it was to join. It gets
   * the id and the birth of the one that the page `guessed` would come, so that it is the same node.
   */
  enter(group: Live, type: string, props: unknown, owner: Owner | undefined, seq: number, guessed?: Saved): Live {
    const { tick } = this
    this.next = seq
    this.restoring = true
    if (guessed) {
      this.known = guessed.id
      this.tick = guessed.born!.tick
    }
    try {
      return this.now(group.join!(props, owner, type))
    } finally {
      this.restoring = false
      this.tick = tick
    }
  }

  /**
   * Go to a commit that the room told of, to run ahead from there. The room says nothing of which presses a menu has taken,
   * so that is as the page `guessed` it of the same tick. So is what only a solver knows, if it `knows` all bodies.
   */
  proceed(told: Image, guessed: Image | undefined, knows: boolean): View<unknown> {
    this.at = undefined
    this.restore(told)
    let lived: ReadonlySet<number> | undefined
    const had = (node: number) => (lived ??= new Set(guessed ? livingIn(guessed.root) : [])).has(node)
    for (const [name, server] of this.servers) server.proceed?.(knows ? guessed?.servers[name] : undefined, had)
    this.spent = guessed?.spent ?? nobody
    return this.at = new View<unknown>(this, this.save())
  }

  /** End a node. One that a `make` added stays, as what its parent still holds. */
  leave(node: Live) {
    touch(node)
    this.end(node)
  }

  /** Make a node again that was given other props. It is the same node, with the same state and the same nodes below it. */
  renew(node: Live, props: unknown): Live {
    const { tick, random } = this, group = node.parent!, there = [...group.children]
    touch(group)
    this.restoring = true
    try {
      const made = this.now(this.again(group, node, { ...this.saved(node), props }, false))
      group.children = there.map(it => it === node ? made : it)
      return made
    } finally {
      this.restoring = false
      this.tick = tick
      this.random = random
      this.order = undefined
    }
  }

  /** A tree that stands at a commit: this one, or another that goes there. */
  lease(view: View<unknown>): Tree {
    if (this.at === view || this.page) return this
    const other = this.other ??= this.second(view.image, this.part)
    if (other.at !== view) {
      other.at = undefined
      other.restore(view.image)
      other.lacks = view.lacks
      other.at = view
    }
    return other
  }

  /** Another tree of this game, for its commits, for parts of them or to go on from one. */
  second({ dt, root }: Image, part: boolean, steps = this.steps): Tree {
    return opened(this.root.kind, this.root.props, this.given, {
      dt, globals: this.globals, actions: this.actions, plays: this.plays, solo: this.solo, copy: true, again: true, part, steps,
      hides: part === this.part ? this.hides : this.hides && new Map(), sourceOf: this.sourceOf,
      ...root.born!
    })
  }

  /** Read without changing anything. Who wants only what is `agreed` gets no answer to what is late here. */
  read<A>(node: Live, effect: (shape: never) => A | Run<A>, agreed = this.agreed): A {
    const { reading: before, agreed: wanted } = this
    this.reading = true
    this.learned = false
    this.agreed = agreed
    try {
      return this.now(within(node, () => {
        const made = effect(node.shape!.of as never)
        return Effect.isEffect(made) ? made as Run<A> : Effect.succeed(made)
      })) as A
    } finally {
      this.reading = before
      this.agreed = wanted
      // Whoever asked has the answer.
      if (this.learned) this.suspect()
    }
  }
}

const numbersOf = ({ id, seq }: Live) => seq === id ? { id } : { id, seq }

/** What names a bot for as long as its node lives. A node can have more than one. */
const botOf = (node: Live, down: Drive["down"]) => `${node.id} ${down.at}`
/** The ids of the nodes that lived in a commit. */
const livingIn = (saved: Saved): readonly number[] => saved.freed ? [] : [saved.id, ...saved.children.flatMap(livingIn)]
/** The children a commit holds. Members of a group are only there while they live. */
const kept = (node: Live) => node.join ? node.children.filter(it => !it.freed) : node.children
/** A node and all below it that a commit holds. */
export function* held(node: Live): Generator<Live> {
  yield node
  for (const child of kept(node)) yield* held(child)
}

const onlyConnects = "What a group does for each member, the search for a signal and the body of a mode run again after a rollback. " +
  "So they can only connect signals and declare. Read and change the rest of the game in a handler, after `spawn` or in Mode.enter"

const waits = "A node cannot wait, because a tick has to end and a rollback cannot save what waits. " +
  "Use Node.after, Node.every or Node.timer"

const pageWaits = "A handler cannot wait, because the page has to go on. Use Node.fork for what waits, or Node.after"

const isJson = Schema.is(Schema.Json)
/** Without a schema, a value is saved as it is, so JSON must hold it. */
function plain(value: unknown) {
  if (value === undefined) return null
  if (isJson(value)) return value
  throw new TypeError("JSON does not hold this value. Give Node.state a `schema`, or the node a schema for its `props`")
}

/** Build a tree from nothing: that of a game that begins, or one for a game that goes on, whose root is made `again`. */
export function opened(
  kind: Kind, props: unknown, services: Context.Context<never>, options: Start
): Tree {
  const tree = new Tree(services, options)
  tree.restoring = options.again ?? false
  try {
    tree.now(tree.mount(kind, kind.key, props, undefined))
  } finally {
    tree.restoring = false
  }
  return tree
}

/** The game at one tick, as a view or a test reads it. */
export class View<out Shape> {
  /** What its tree lacked then. @internal */
  readonly lacks: Lacks
  /** @internal */
  constructor(
    readonly tree: Tree, readonly image: Image, readonly part?: Live, readonly echoes: readonly Echo[] = []
  ) {
    this.lacks = tree.lacks
  }
  /**
   * Read what the root offers, as it was at this tick. Reading cannot change the game.
   */
  read<A>(what: (root: Shape) => A | Effect.Effect<A, Unknown, any>): A {
    return this.ask(what, false)
  }
  /** The same for who wants only what is `agreed`, if it is not for who looks at it. @internal */
  ask<A>(what: (root: Shape) => A | Effect.Effect<A, Unknown, any>, agreed: boolean): A {
    const tree = this.tree.lease(this)
    return tree.read(this.part ?? tree.root, what as never, agreed)
  }
}

const counter = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const uint32 = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))
const saved: Schema.Codec<Saved> = Schema.Struct({
  id: counter, seq: Schema.optionalKey(counter), type: Schema.String, name: Schema.String, props: Schema.Json, cells: Schema.Array(Schema.Json),
  children: Schema.Array(Schema.suspend((): Schema.Codec<Saved> => saved)),
  born: Schema.optionalKey(Schema.Struct({ tick: counter, random: uint32 })),
  owner: Schema.optionalKey(Schema.Struct({ id: Schema.String, slot: counter })), freed: Schema.optionalKey(Schema.Literal(true))
})
const image = Schema.Struct({
  tick: counter, dt: Schema.Finite.check(Schema.isGreaterThan(0)), next: counter, random: uint32,
  players: Players,
  spent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  servers: Schema.Record(Schema.String, Schema.Json), root: saved
})

const read = Schema.decodeUnknownSync(image, { onExcessProperty: "error" })

/**
 * Read a commit that was written as JSON. A node gets its numbers when it is made, so siblings are in the order in which
 * they joined, nobody shares a number, and the next one is still free.
 */
export function parse(json: unknown): Image {
  const image = read(json), ids = new Set<number>(), seqs = new Set<number>()
  const visit = (node: Saved) => {
    const { id, name, born, owner, children } = node, seq = seqOf(node)
    if (ids.has(id) || seqs.has(seq) || seq >= image.next) throw new TypeError(`${name} has the id ${id}, which is not its own`)
    if (born && born.tick > image.tick) throw new TypeError(`${name} was made at tick ${born.tick}, after this one`)
    if (owner && !image.players.some(player => player.id === owner.id && player.slot === owner.slot)) {
      throw new TypeError(`${name} belongs to ${owner.id}, who is not in the match`)
    }
    if (children.some((child, i) => seqOf(child) <= seqOf(children[i - 1] ?? node))) {
      throw new TypeError(`${name} has children in another order than they were made`)
    }
    ids.add(id)
    seqs.add(seq)
    children.forEach(visit)
  }
  visit(image.root)
  if (image.root.freed) throw new TypeError(`${image.root.name} is the root, which never ends`)
  return image
}

/** Add a child under a name that no sibling has. */
export const adopt = <Shape>(kind: Kind, name: string, props: unknown): Run<Shape> =>
  Effect.map(join(kind, name, props), made => made.shape!.of as Shape)

const join = (kind: Kind, name: string, props: unknown): Run<Live> => Effect.flatMap(Into, parent => {
  if (!canName(name)) throw new TypeError(unnameable)
  if (parent.children.some(it => it.name === name)) throw new TypeError(`${pathOf(parent)} has two children named ${name}`)
  return parent.tree.mount(kind, name, props, parent)
})

/** Add a child that `own` makes, and let the node that is made fill it. What `inside` declares is of that node. */
export const fill = <A>(name: string, own: Run<unknown>, inside: Run<A>): Run<A> =>
  Effect.flatMap(join({ key: "Node.box", make: () => Effect.asVoid(own), box: true }, name, {}), box => Effect.provideService(inside, Into, box))

/** What only a page can do. */
export function pageOf(node: Live): Page {
  if (!node.tree.page) throw new TypeError(`${pathOf(node)} is part of a game, and only a page can do this`)
  return node.tree.page
}

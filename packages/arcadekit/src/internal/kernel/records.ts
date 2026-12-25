/**
 * What the kernel runs: compiled scene records, the committed state and the values that enter a tick.
 *
 * Everything here is untyped on purpose. The typed surface in `Scene.ts` compiles a `Logic` into a `Record`, and the
 * conformance driver hands the same shape straight to `program`, so one core answers for both.
 */
import type * as Schema from "effect/Schema"
import type { Pressable } from "../../input/actions.js"
import type { Frame } from "../../input/frame.js"
import type { Parts, Plan as WorldPlan } from "../world.js"
import type { Ref } from "../../ecs/Entity.js"

export type { Frame }
export type { WorldPlan }

/** A model is opaque to the kernel. Only its contract's codec knows what is inside. */
export type Model = Readonly<Record<string, unknown>>

/** What hands a local scene messages from outside the tick, by its key. A feed and a request may share a key. */
export interface Source {
  readonly kind: "feed" | "request"
  readonly key: string
}

/** Whether one of the two takes the place of the other: they are of one kind and run under one key. */
export const sameSource = (a: Source, b: Source) => a.kind === b.kind && a.key === b.key

/**
 * A message from outside the tick, addressed by path: what a view or an Effect tells its own local scene, and what a
 * session's authority tells a scene of the simulation.
 */
export interface Note {
  readonly to: string
  readonly tag: string
  readonly body?: unknown
  /** Local tier only: what it came from. A scene that has stopped the feed or replaced the request does not hear it. */
  readonly source?: Source
}

/** What a scene emitted in a committed tick, as a local scene and a policy hear it. */
export interface Fact {
  readonly scene: string
  readonly key: string | null
  readonly tag: string
  readonly body: unknown
}

export interface Input {
  /** Members in slot order. */
  readonly roster: readonly string[]
  readonly frames: Readonly<Record<string, Frame>>
  /** Local tier only: what the scenes of a session emitted in ticks it has just confirmed. */
  readonly confirmed?: readonly Fact[]
  /**
   * Whose frame may carry `Message.authority`. Nobody's by default. It may be no member, as a server is none, and then
   * it has a frame only in a tick it says something in.
   */
  readonly authority?: string
}

/** How one node reads the others in its scope, each through its `shares` when it has one. */
export interface Reads {
  readonly get: (scene: string, key?: string) => unknown
  readonly all: (scene: string) => ReadonlyMap<string | null, unknown>
  /**
   * What `get` answered at the host tick before this one, for a view that is drawn between the two. It is the value as
   * it was shown then, which no rollback rewrites. Nothing, when the node has been mounted since.
   */
  readonly was?: (scene: string, key?: string) => unknown
}

/**
 * The state of a session a view does not read by itself. A session has two: the newest commit it has confirmed, which
 * nothing takes back, and the one it predicts, which is what the player is shown. A local scene reads the first and a
 * view inside the session draws the second, so each finds the other one here.
 */
export interface OtherState {
  /** For the view of a local scene. */
  readonly predicted?: Reads
  /** For a view inside a session, with this node's own model, which is `undefined` where no such node is confirmed. */
  readonly confirmed?: Reads & {
    readonly model: unknown; readonly previous?: unknown; readonly parts?: unknown; readonly previousParts?: unknown
  }
}

/** An immutable transition. Every method returns a new one, and a handler returns the last one it made. */
export interface Transition {
  readonly model: unknown
  readonly set: (model: unknown) => Transition
  readonly evolve: (patch: Readonly<Record<string, unknown>>) => Transition
  readonly emit: (tag: string, body?: unknown) => Transition
  readonly send: (scene: string, tag: string, body?: unknown, key?: string) => Transition
  readonly after: (key: string, ticks: number, tag: string, body?: unknown) => Transition
  readonly cancel: (key: string) => Transition
  /** Local tier only: an Effect or a command ticket whose result comes back as a message to this scene. */
  readonly run: (effect: unknown) => Transition
  /** Local tier only: keep a stream of messages for this scene alive under a key. A running key is kept as it is. */
  readonly watch: (key: string, stream: unknown) => Transition
  /** Local tier only: stop the feed under this key. Unmounting the scene stops every feed it opened. */
  readonly unwatch: (key: string) => Transition
  /** Local tier only: press a button or make a choice for the seat this handler ran for, in its next frame. */
  readonly press: (input: Pressable) => Transition
  /** Simulation tier only: edit this scene's ECS world once the handler's transition is accepted. */
  readonly write: (change: (world: never) => undefined) => Transition
  /** A scene that lives in a world only: its parts, with what this chain has already put. */
  readonly parts: unknown
  /** A scene that lives in a world only: replace parts of its own entity, by value or from the previous value. */
  readonly put: (patch: Readonly<Record<string, unknown>>) => Transition
  /** Send a message to whatever scene lives at an entity, if it accepts it. */
  readonly tell: (entity: Ref, tag: string, body: unknown) => Transition
  /** Simulation tier only: add a member to the nearest collection of this scene, at this tick's commit. */
  readonly spawn: (scene: string, props?: Model) => Transition
  /** Simulation tier only: end this scene at this tick's commit. Only one that was spawned can end itself. */
  readonly free: () => Transition
}

export interface Turn extends Transition {
  readonly key: string | null
  readonly props: Model
  readonly tick: number
  readonly dt: number
  readonly body: unknown
  /** The key of the scene that emitted the message being handled. */
  readonly from: string | null
  /** Who pressed or chose. */
  readonly player: string | null
  /** The station that pressed or chose. A local scene reads this in place of `player`. */
  readonly seat: number
  readonly input: (action: string) => number
  /** Other scenes as they were when this round began, through their `shares` when they have one. */
  readonly get: (scene: string, key?: string) => unknown
  readonly all: (scene: string) => ReadonlyMap<string | null, unknown>
  /** Local tier only: the same reads of what the player is shown. The two above read what a session has confirmed. */
  readonly predicted: Reads
  readonly random: () => number
  /** This scene's ECS world, or the one it lives in, as it stands. `undefined` when there is neither. */
  readonly world: unknown
  /** The entity of a scene that lives in a world. */
  readonly entity: Ref | undefined
  readonly roster: readonly string[]
  /** The routed value of one action for one member of the roster. */
  readonly inputOf: (player: string, action: string) => number
  /** Local tier only: the checkpoint of the session this node selected under one name of its `children`. */
  readonly checkpoint: (name: string) => string | undefined
}

export type Handler = ($: Turn) => Transition | unknown
type Handlers = Readonly<Record<string, Handler>>

/** One compiled scene. Handlers are keyed by tag, so the kernel never looks at a contract or a schema. */
export interface Record_ {
  readonly name: string
  /** The key is a player, who owns this scene and its subtree. */
  readonly owned?: true
  /** Local tier only. Without it the scene belongs to the seat that opened it. */
  readonly owner?: "shared"
  readonly uses?: readonly string[]
  /** Action ids this scene listens to. */
  readonly input?: readonly string[]
  /** Action ids nothing outside this scene's subtree receives while it exists. */
  readonly captures?: "all" | readonly string[]
  /** Decoders of the choices this scene listens to, by action id. */
  readonly choices?: Readonly<Record<string, (data: unknown) => unknown>>
  /** Tags of the messages only the session authority may send. */
  readonly authorized?: readonly string[]
  /**
   * Turn a message body that travelled in a frame back into the message it was. A body built inside this tree is
   * already one and comes back unchanged, so a payload with a schema of its own survives a recording and the wire.
   */
  readonly decode?: (tag: string, body: unknown) => unknown
  /** The public projection of model and props. Without it a reader sees the model itself. */
  readonly shares?: (state: { readonly model: unknown; readonly props: Model; readonly parts?: unknown }) => unknown
  /** Throws when a value does not fit the schema the scene declared for it. `last` is a frozen one that did. */
  readonly checks?: { readonly [Part in "model" | "props"]?: (value: unknown, last?: unknown) => void }
  /** Rules by name that every commit of the scene keeps. */
  readonly invariants?: Readonly<Record<string,
    (state: {
      readonly model: unknown; readonly props: Model; readonly world?: unknown; readonly parts?: unknown
    }) => boolean>>
  /** The ECS world of this scene. It stays inside the scene: `shares` never sees it. */
  readonly world?: WorldPlan
  /** The world of a scene above this one, which this scene lives in as one entity. */
  readonly within?: WorldPlan
  /** The parts of that entity. */
  readonly parts?: Parts
  /** What the parts hold when the scene mounts. It runs after `init`. */
  readonly place?: (at: Pick<Turn, "key" | "props" | "random"> & { readonly model: unknown }) => unknown
  /** Action ids the world's systems read, beyond the ones the scene itself lists. */
  readonly systemInput?: readonly string[]
  readonly init?: (
    $: Pick<Turn, "key" | "props" | "random" | "world"> & {
      /** Schedule a timer from the moment the node exists. It is due `ticks` ticks after the commit that mounts it. */
      readonly after: (key: string, ticks: number, tag: string, body?: unknown) => void
    }
  ) => unknown
  readonly children?: (at: {
    readonly model: unknown
    readonly props: Model
    readonly key: string | null
    readonly roster: readonly string[]
  }) => readonly (Child | false)[]
  /** What happens on a message, by its tag. */
  readonly update?: Handlers
  /** What happens on a press or a choice, by action id. */
  readonly press?: Handlers
  /** What happens when another scene emits, by `"Scene.Message"`. */
  readonly on?: Handlers
  readonly step?: Handler
  /** What the checkpoint encodes with. The tick never looks at them. */
  readonly codecs?: {
    readonly model?: Schema.ConstraintCodec<unknown, unknown>
    readonly props?: Schema.ConstraintCodec<unknown, unknown>
    readonly messages?: Readonly<Record<string, Schema.ConstraintCodec<unknown, unknown>>>
  }
}

export interface Child {
  readonly scene: Record_
  /** This entry stands for every member that was spawned into it. The kernel keeps the list, on the parent's node. */
  readonly many?: true
  /** The props of the members such an entry has from the moment it opens. */
  readonly start?: readonly Model[]
  readonly key?: string
  readonly props?: Model
  /** The entry of `children` this child came from. A view draws a slot by that name. */
  readonly name?: string
  /** The view this child is drawn with, learned from the parent's view. */
  readonly view?: Sight
  /** Local tier only: this child is a simulation behind a session of its own. */
  readonly session?: unknown
  /** Local tier only: the room of that session. It is part of the path, so another room is another child. */
  readonly room?: string
  /**
   * Local tier only: a view inside a session places this child on what is confirmed and no longer on what the player is
   * shown. It lives on, because only a confirmed commit ends it, but nobody sees it, so it takes no input.
   */
  readonly hidden?: true
}

/** What the commit asks a view: which view draws each slot, and which local children the view adds. */
export interface Placement {
  readonly drawn: ReadonlyMap<string, Sight>
  readonly placed: readonly Child[]
  /** The surface an HTML view opened on this node with `h.viewport`, which the children it draws sit on. */
  readonly surface?: readonly [number, number]
}

/**
 * The size of the element a panel fills at one node, or `undefined` while no page shows it there. A panel is asked for
 * by its `place`, because two panels may draw one node at two sizes.
 */
export type Measured = (panel: Sight["place"]) => readonly [number, number] | undefined

/** A view, as the commit sees it: the logic it belongs to and what it places. */
export interface Sight {
  readonly scene: Record_
  readonly place: (at: Seen) => Placement
  /**
   * The surface a renderer panel opens at a node, in logical units. A panel that fills its element has none until it is
   * on a page. An HTML view and a sizeless panel open no surface.
   */
  readonly surface?: (measured: Measured) => readonly [number, number] | undefined
}

/**
 * What a view reads while the commit asks it for its children. It is everything the commit itself knows, so a view
 * that places a child on an action, a link, a world or the tick places it on the same value the host will draw.
 */
export interface Seen extends OtherState {
  readonly model: unknown
  readonly props: Model
  readonly key: string | null
  /** The commit the view is asked on: the one being decided, or inside a session the session's own. */
  readonly tick: number
  /**
   * The surface this node is drawn on, which is the nearest renderer panel with a size of its own, at or above it.
   * A node no surface draws has none.
   */
  readonly surface?: readonly [number, number]
  readonly measured: Measured
  /** The stations of this machine and the roster member each one plays. */
  readonly seats: readonly Seat[]
  /** The routed value of one action at this node, by action id. Routing uses the last commit, as the tick does. */
  readonly input: (action: string) => number
  /** This scene's ECS world at this commit, or `undefined` when it declared none. */
  readonly world: unknown
  /** What the entity of this scene holds at this commit, or `undefined` when it lives in no world. */
  readonly parts?: unknown
  /** How each session child of this node stands with its room, by the entry of `children` it came from. */
  readonly links: ReadonlyMap<string, Link>
  readonly get: (scene: string, key?: string) => unknown
  readonly all: (scene: string) => ReadonlyMap<string | null, unknown>
}

export interface Seat {
  readonly seat: number
  readonly player: string
}

/** A node of a session's simulation, as the local tree sees it: readable and addressable, never run here. */
export interface Foreign {
  readonly node: Node
  readonly scene: Record_
  readonly props: Model
  readonly owner: string | null
  /** The tick of the commit this node is part of. A session counts its own. */
  readonly tick: number
  /** The node's path inside the simulation. */
  readonly within: string
  /** The entry of the parent's `children` this node came from. */
  readonly slot?: string
  /** What its entity holds at this commit, for a scene that lives in a world. */
  readonly parts?: unknown
  /** The parent's path inside the simulation, absent for the simulation's root. */
  readonly under: string | undefined
}

/** What a local tree sees of one session. */
export interface Inside {
  /** The newest commit the session has confirmed. Local scenes read it, and hang on it where a view places them. */
  readonly nodes: readonly Foreign[]
  /** The commit the session predicts, which is what the player is shown. Absent while the two are one commit. */
  readonly predicted?: readonly Foreign[]
  /** Members of the session's roster in slot order. Seat n plays slot n. */
  readonly roster: readonly string[]
  /**
   * The stations of this machine inside the session and the member each one plays, when they are not the roster
   * itself. An online session has one: the room gives one machine one member, whoever else is in the match.
   */
  readonly seats?: readonly Seat[]
}

export interface Timer {
  readonly key: string
  readonly due: number
  readonly tag: string
  readonly body?: unknown
}

/**
 * A pause of a match that several machines share. Everybody stands still until the member lets go, leaves or has no
 * time left.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Paused {
  /** The member who asked for it. */
  readonly by: string
  /** Whole seconds until the match goes on without them. */
  readonly left: number
}

/** How a session child of one node stands with the room it joined. */
export interface Link {
  /** The room an online session joined. A local session has none. */
  readonly room: string | null
  /**
   * `connecting` while the room has not answered, `live` once the match is running, `lost` when the link ended,
   * `desynced` when this machine and its peers disagreed about a confirmed tick, and `rejected` when a checkpoint
   * the session was told to resume from does not belong to this logic. A local session is otherwise always `live`.
   */
  readonly status: "connecting" | "live" | "lost" | "desynced" | "rejected"
  /** The roster member this machine plays, once the room assigned one. */
  readonly member: string | null
  /** Why the link is no longer live. */
  readonly reason?: string
  /** The pause a member asked the room for, from the moment the room announces it. The link stays `live`. */
  readonly paused?: Paused
}

/** One member that a handler spawned. Its key is a number that its parent never gives out again. */
export interface Spawned {
  /** The entry of the parent's `children` it belongs to. */
  readonly slot: string
  readonly key: number
  readonly props: Model
}

export interface Brood {
  /** The key of the next member, whichever collection it joins. */
  readonly next: number
  /** The collections the logic selects at this commit. One that closes loses its members. */
  readonly open: readonly string[]
  /** Oldest first. */
  readonly live: readonly Spawned[]
}

export interface Node {
  readonly path: string
  readonly key: string | null
  /** Mount serial: the tick whose commit created the node. */
  readonly mounted: number
  /** The seat that opened a local scene. Always null in a simulation. */
  readonly opener: string | null
  readonly model: unknown
  readonly timers: readonly Timer[]
  readonly random: number
  /** The scene's ECS world at this commit, when it declared one. It is saved, rolled back and replayed with the node. */
  readonly world?: unknown
  /** Where this scene lives in the world of the scene above it. */
  readonly entity?: Ref
  /** Simulation tier only: the members of this scene's collections, when its logic has selected any. */
  readonly spawned?: Brood
}

/**
 * A node with its fields in one order, for the text of a commit. A node gains some of them as it goes, and a restored
 * one has them all at once, so without this the same commit could have two texts.
 */
export const inOrder = ({ world, entity, spawned, ...node }: Node): Node => ({
  ...node, ...(world !== undefined && { world }), ...(entity && { entity }), ...(spawned && { spawned })
})

/** A commit. All of it is plain data, and all of it is a checkpoint. */
export interface State {
  readonly tick: number
  readonly seed: number
  readonly roster: readonly string[]
  /** Tree order: a parent, then its children in the order it selects them. */
  readonly nodes: readonly Node[]
  /** Per player, held buttons whose press went to a captor through another action. Blocked until released. */
  readonly spent: Readonly<Record<string, readonly string[]>>
}

/** What a test may watch or disturb. */
export interface Probe {
  /** Visit scenes in reverse. The result must not change. */
  readonly reverse?: boolean
  readonly mail?: (round: number, from: string, to: string, tag: string) => void
  /** A press or a choice in the frames of this tick, before routing decides which scenes hear it. */
  readonly input?: (player: string, action: string, data?: unknown) => void
  /** What scenes emitted in the committed tick, by round, then by the emitter's place in the tree. */
  readonly emitted?: (fact: Fact) => void
  /** Local tier only: an Effect or command ticket a handler started, with the node that started it. */
  readonly ran?: (path: string, effect: unknown, seat: string) => void
  /** Local tier only: a feed a handler opened, or cancelled when `stream` is null, with the node that owns it. */
  readonly watched?: (path: string, key: string, stream: unknown | null, seat: string) => void
  /** Local tier only: input a handler raised, which joins a seat's next frame as if a device had made it. */
  readonly pressed?: (input: Pressable, seat: string) => void
  /** A profiler for the ECS systems of one node, by path. */
  readonly timing?: (path: string) => SystemClock | undefined
}

/** What a profiler measures around one ECS system. */
export interface SystemClock {
  readonly now: () => number
  readonly system: (name: string, phase: string, start: number, end: number) => void
}

/** A committed node joined with what can be derived again: its logic, props, owner and place in the tree. */
export interface Live {
  readonly node: Node
  readonly scene: Record_
  readonly props: Model
  readonly parent: Live | undefined
  readonly owner: string | null
  readonly children: Live[]
  /** The entry of the parent's `children` this node came from. A view draws that slot by name. */
  readonly slot?: string
  /** The scene above whose world this one lives in. */
  readonly host?: Live
  /** What its entity holds at this commit. Each part is read when it is asked for. */
  readonly parts?: unknown
  /** The view that draws this node, when one does. */
  readonly view?: Sight
  /** The stations this node answers to. A session replaces them with its roster. */
  readonly seats?: readonly Seat[]
  /** Set on a node of a session's simulation: the session's path, the node's path inside it and its commit's tick. */
  readonly remote?: { readonly at: string; readonly within: string; readonly tick: number }
  /** Set on the node of a session: what it is a session of. */
  readonly session?: unknown
  /** Local tier only: nobody sees this node, because it is, or is below, a child its view no longer places. */
  readonly hidden?: true
}

/**
 * What tells a node in every tree that holds it. One machine keeps a tree of what is confirmed and one of what is
 * predicted: a local node is the same node in both, and a node of a session's simulation stands at the same path.
 */
export const placeOf = ({ node, remote }: Live) => remote ? node.path : node

export const MaxRounds = 64

/**
 * The tick a timer set now runs at. A delay that is not a whole number of ticks would never compare as due, and a
 * checkpoint would write it as `null`, so it is refused where it is set.
 */
export function dueIn(now: number, ticks: number): number {
  if (!Number.isSafeInteger(ticks) || ticks < 1 || !Number.isSafeInteger(now + ticks)) {
    throw new RangeError(`Expected a timer of one tick or more, not ${ticks}`)
  }
  return now + ticks
}

export const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export const inside = (live: Live | undefined, top: Live): boolean =>
  live !== undefined && (live === top || inside(live.parent, top))

/** A 32-bit stream per node. Its whole state is one number in the checkpoint. */
export function draw(state: number): readonly [value: number, next: number] {
  const next = (state + 0x6d2b79f5) >>> 0
  let t = Math.imul(next ^ (next >>> 15), 1 | next)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return [((t ^ (t >>> 14)) >>> 0) / 2 ** 32, next]
}

export const hash = (text: string) =>
  [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)

/**
 * The node a caller outside the tree means by a contract's name. A child placed under a key only to restart it, such
 * as one race per run, is found without the key.
 */
export function nodeAt(state: Pick<State, "nodes">, name: string, key?: string): Node | undefined {
  const named = state.nodes.filter(node => {
    const own = node.key === null ? name : `${name}:${node.key}`
    return node.path === own || node.path.endsWith(`/${own}`)
  })
  return key === undefined ? named.find(node => node.key === null) ?? named[0] : named.find(node => node.key === key)
}

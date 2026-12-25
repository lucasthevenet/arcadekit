/**
 * The running tree of nodes.
 *
 * Every node is an Effect service. Its `make` runs once, when the node joins the tree: it adds children, declares state
 * and connects handlers. After that only handlers run. The tree owns every cell of state, so a commit is a plain tree of
 * values, and going back to one is putting those values back.
 *
 * A node that has to be made again runs `make` as it first did: at the same tick, with the same ids and the same random
 * numbers. What was saved is put over it afterwards. So `make` never learns that it is being repeated. What it could
 * learn from the rest of the game is refused, because the rest of the game has moved on.
 */
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Random from "effect/Random"
import * as Scheduler from "effect/Scheduler"
import * as Schema from "effect/Schema"
import { freeze } from "../data.js"
import { NodeFailed } from "../errors.js"
import { jsonOf } from "../json.js"
import { draw } from "../kernel/records.js"
import type { Frame } from "../world.js"

type Run<A = void> = Effect.Effect<A, never, any>

/** Turns a value into JSON and back, for a checkpoint. The services are those of the program that loads it. */
export interface Codec {
  readonly encode: (value: unknown) => unknown
  readonly decode: (json: unknown, services: Context.Context<never>) => unknown
}

/** One node of a commit. Nodes that did not change are the same object in the next one. */
export interface Saved {
  readonly id: number
  readonly type: string
  readonly name: string
  readonly props: unknown
  readonly cells: readonly unknown[]
  /** Nodes that `make` adds by name, or the members of a group in the order they joined. */
  readonly children: readonly Saved[]
  /** What the match stood at when the node was made. Only the root and members of a group are ever made again alone. */
  readonly born?: Born | undefined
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
  readonly roster: readonly string[]
  readonly servers: Readonly<Record<string, unknown>>
  readonly root: Saved
}

/** What the runtime knows of a node class. */
export interface Kind {
  readonly key: string
  readonly make: (props: any) => Run<unknown>
  /** The schema of its props, for a node that joins a group and is saved with them. */
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
}

export interface Listener {
  readonly node: Live
  /** The node it was connected for: the node itself, or the member of a group. */
  readonly owner: Live
  readonly seq: number
  readonly hear: (value: any) => Run
}

/** Who hears an event, in the order in which the nodes joined. That order is the same on every machine. */
export class Channel {
  private readonly listeners: Listener[] = []
  add(listener: Listener) {
    this.listeners.push(listener)
    return () => {
      const at = this.listeners.indexOf(listener)
      if (at >= 0) this.listeners.splice(at, 1)
    }
  }
  tell(value: unknown): Run {
    if (this.listeners.length === 0) return Effect.void
    // A handler may free or spawn a listener, so this event goes to those who listened when it happened. The order in
    // which they connected says nothing: a node that was made again connected late.
    const heard = this.listeners.toSorted((a, b) =>
      a.node.id - b.node.id || a.owner.id - b.owner.id || a.seq - b.seq)
    return Effect.forEach(heard, ({ node, owner, hear }) =>
      owner.freed ? Effect.void : within(node, () => hear(value)), { discard: true })
  }
}

/** How poses of one dimension are combined. */
export interface Space<P> {
  readonly identity: P
  /** `own` as seen from outside `above`. */
  readonly compose: (above: P, own: P) => P
  readonly lerp: (from: P, to: P, t: number) => P
}

interface Place {
  readonly space: Space<any>
  readonly cell: number
  /** A body moves by itself, so what carries its node does not carry it. */
  readonly free: boolean
}

export interface Clocked {
  readonly cell: number
  readonly run: Run
}

/** The state of a countdown, in ticks. A stopped one is null. */
export type Countdown = { readonly left: number; readonly every: number } | null

export class Live {
  /** Null until the node is made. */
  shape: { readonly of: unknown } | undefined
  freed = false
  /** Whether anything in or below this node differs from `last`. */
  touched = true
  last: Saved | undefined
  cells: unknown[] = []
  readonly codecs: (Codec | undefined)[] = []
  children: Live[] = []
  place: Place | undefined
  readonly processes: Run[] = []
  readonly timers: Clocked[] = []
  /** What a renderer draws for this node, with the drawing vocabulary it is written for. */
  readonly drawings: { readonly draw: unknown; readonly run: (h: never) => unknown }[] = []
  /** What a server keeps for this node, such as its body. */
  readonly parts = new Map<string, unknown>()
  /** Undone when the node ends. */
  readonly undo: (() => void)[] = []
  /** Set on a group: makes one member. */
  join: ((props: unknown) => Run<Live>) | undefined
  context: Context.Context<never> | undefined
  constructor(
    readonly tree: Tree, readonly kind: Kind, readonly name: string, readonly props: unknown,
    readonly parent: Live | undefined, readonly id: number, readonly born: Born | undefined
  ) {}
}

/** Something that acts on the whole tree once per tick, after every node has processed, such as physics. */
export interface Server {
  value: unknown
  readonly initial: () => unknown
  readonly codec: Codec
  readonly step: Run
}

/** The node whose code is running. */
export class Current extends Context.Service<Current, Live>()("arcadekit/Node/Current") {}

/** Present while `make` runs. State, children and handlers can only be declared there. */
export class Making extends Context.Service<Making, Live>()("arcadekit/Node/Making") {}

/** Present while handlers may be connected: in `make`, and for each member that joins a group. The handler ends with `owner`. */
export class Wiring extends Context.Service<Wiring, { readonly owner: Live }>()("arcadekit/Node/Wiring") {}

export const pathOf = (node: Live): string => node.parent ? `${pathOf(node.parent)}/${node.name}` : node.name

/** Say that a node changed. */
export function touch(node: Live) {
  if (node.tree.reading) throw new TypeError("A view reads the game. Only the game's own handlers can change it")
  for (let at: Live | undefined = node; at && !at.touched; at = at.parent) at.touched = true
}

/** The tree, for a question about the rest of the game. `make` gets no answer, because it could not get the same one again. */
export function rest({ tree }: Live): Tree {
  if (tree.making > 0) {
    throw new TypeError("While a node is made, it cannot look at the rest of the game. Ask in a handler, or pass it as a prop")
  }
  return tree
}

const MaxDepth = 256

/** Run what a node does, with everything above the node in reach. A node that has been freed does nothing. */
export const within = <A>(node: Live, effect: () => Run<A>): Run<A | void> => Effect.suspend((): Run<A | void> => {
  if (node.freed) return Effect.void
  const { tree } = node, before = tree.running
  if (tree.depth >= MaxDepth) throw new Error(`${pathOf(node)}: signals still answer each other after ${MaxDepth} calls`)
  tree.running = node
  tree.depth++
  // It has all there is, so it takes the place of what the caller had. Merging the two would cost more than most handlers.
  return Effect.updateContext(Effect.suspend(effect), () => contextOf(node) as Context.Context<any>).pipe(
    Effect.map(value => {
      tree.running = before
      tree.depth--
      return value
    }),
    Effect.catchCause(cause => {
      tree.running = before
      tree.depth--
      return blame(node, cause)
    })
  )
})

/** Name the node something went wrong in. The innermost one wins. */
function blame(node: Live, cause: Cause.Cause<never>) {
  const error = Cause.squash(cause)
  return Effect.die(error instanceof NodeFailed ? error : new NodeFailed({ node: pathOf(node), cause: error }))
}

/** What a handler of this node can ask for: the services of the program, and every node from this one up. */
function contextOf(node: Live): Context.Context<never> {
  if (node.context) return node.context
  if (!node.shape) throw new Error(`${pathOf(node)} is not ready yet`)
  const above = node.parent ? contextOf(node.parent) : node.tree.services
  return node.context = Context.mergeAll(
    above as Context.Context<any>,
    Context.make(Context.Service<unknown, unknown>(node.kind.key), node.shape.of),
    Context.make(Current, node)
  ) as Context.Context<never>
}

/** What a tree starts from. */
export interface Start extends Born {
  readonly dt: number
}

export class Tree {
  root!: Live
  tick = 0
  dt: number
  next = 1
  random: number
  roster: readonly string[] = []
  readonly services: Context.Context<never>
  readonly byId = new Map<number, Live>()
  readonly servers = new Map<string, Server>()
  /** What a player does and what enters from outside, by name. */
  readonly channels = new Map<string, Channel>()
  frame: Frame | undefined
  /** The commit this tree is at. Nothing, while it is ahead of one. */
  at: View<unknown> | undefined
  reading = false
  running: Live | undefined
  depth = 0
  /** Counts what a node connects, so that its handlers keep their order. */
  seq = 0
  /** How many nodes are being made, each inside the one before. */
  making = 0
  private readonly waiting: (() => Run)[] = []
  private order: readonly Live[] | undefined
  private doomed: Live[] = []
  /** A second tree of the same game, for whoever looks at a commit this tree is no longer at. */
  private other: Tree | undefined

  constructor(readonly given: Context.Context<never>, options: Start) {
    this.dt = options.dt
    this.tick = options.tick
    this.random = options.random
    this.services = Context.mergeAll(
      given,
      Context.make(Random.Random, this.dice()),
      Context.make(Clock.Clock, this.clock()),
      // A tick is one piece of work. It never makes room for others, however long it is.
      Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
      Context.make(Scheduler.PreventSchedulerYield, true)
    )
  }

  /** The random numbers of the match. They are part of its state, so every machine and every replay draws the same. */
  private dice(): typeof Random.Random.Service {
    const next = () => {
      if (this.reading) throw new TypeError("A view that draws from the match's random numbers would change the match")
      const [value, state] = draw(this.random)
      this.random = state
      return value
    }
    return {
      nextDoubleUnsafe: next,
      nextIntUnsafe: () => Math.floor(next() * (2 * Number.MAX_SAFE_INTEGER + 1)) + Number.MIN_SAFE_INTEGER
    }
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
    const exit = Effect.runSyncExitWith(this.services as Context.Context<any>)(effect)
    if (Exit.isSuccess(exit)) return exit.value
    const { running } = this, error = Cause.squash(exit.cause)
    this.running = undefined
    this.depth = 0
    throw Cause.isAsyncFiberError(error) && running
      ? new NodeFailed({ node: pathOf(running), cause: new TypeError(waits) }) : error
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Making and ending nodes
  // -------------------------------------------------------------------------------------------------------------------

  mount(kind: Kind, name: string, props: unknown, parent: Live | undefined): Run<Live> {
    return Effect.suspend(() => {
      if (this.reading) throw new TypeError("A view cannot add nodes")
      const node = new Live(
        this, kind, name, freeze(props), parent, this.next++,
        !parent || parent.join ? Object.freeze({ tick: this.tick, random: this.random }) : undefined
      )
      if (parent) {
        parent.children.push(node)
        if (parent.shape) touch(parent)
      }
      this.byId.set(node.id, node)
      this.order = undefined
      this.making++
      const context = Context.mergeAll(
        this.services as Context.Context<any>, Context.make(Current, node), Context.make(Making, node),
        Context.make(Wiring, { owner: node })
      )
      const made = Effect.provideContext(Effect.suspend(() => kind.make(node.props)), context)
      return Effect.flatMap(Effect.catchCause(made, cause => blame(node, cause)), shape => {
        node.shape = { of: shape }
        // What waits for the nodes above waits until the last of them is made.
        return Effect.as(--this.making === 0 ? this.wake() : Effect.void, node)
      })
    })
  }

  /** Run once every node that is being made is ready. */
  later(run: () => Run) {
    this.waiting.push(run)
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
    touch(node.parent)
    this.order = undefined
    const mark = (at: Live) => {
      at.freed = true
      at.children.forEach(mark)
    }
    mark(node)
    this.doomed.push(node)
  }

  private bury() {
    for (const node of this.doomed) this.end(node)
    this.doomed = []
  }

  /** Forget a node. One that its parent always adds stays there, freed, because the parent still holds what it offers. */
  private end(node: Live) {
    const close = (at: Live) => {
      at.children.forEach(close)
      at.freed = true
      for (const undo of at.undo.splice(0)) undo()
      if (this.byId.get(at.id) === at) this.byId.delete(at.id)
    }
    close(node)
    this.order = undefined
    if (node.parent?.join) node.parent.children = node.parent.children.filter(it => it !== node)
  }

  /** Every node, each before those below it and in the order they were added. */
  nodes(): readonly Live[] {
    if (this.order) return this.order
    const order: Live[] = []
    const visit = (at: Live) => {
      if (at.freed) return
      order.push(at)
      at.children.forEach(visit)
    }
    visit(this.root)
    return this.order = order
  }

  channel(name: string): Channel {
    let found = this.channels.get(name)
    if (!found) this.channels.set(name, found = new Channel())
    return found
  }

  // -------------------------------------------------------------------------------------------------------------------
  // One tick
  // -------------------------------------------------------------------------------------------------------------------

  /** Players come and go, then messages and presses arrive, then timers, then every node, then the servers. */
  run(frame: Frame, mail: readonly { readonly _tag: string }[]) {
    this.frame = frame
    this.tick = frame.tick
    this.dt = frame.dt
    const before = this.roster, roster = frame.seats.map(seat => seat.player as string)
    if (before.join("\n") !== roster.join("\n")) this.roster = Object.freeze(roster)
    const gone = before.filter(player => !roster.includes(player)), came = roster.filter(player => !before.includes(player))
    try {
      this.now(Effect.gen({ self: this }, function*() {
        for (const player of gone) yield* this.channel("left").tell(player)
        for (const player of came) yield* this.channel("joined").tell(player)
        for (const message of mail) yield* this.channel(`told/${message._tag}`).tell(message)
        for (const { player, action, data } of frame.events) yield* this.channel(`${action}/${player}`).tell(data)
        for (const node of this.nodes()) for (const timer of node.timers) yield* this.count(node, timer)
        // A node that joins during this walk first processes on the next tick.
        for (const node of this.nodes()) for (const process of node.processes) yield* within(node, () => process)
        for (const { step } of this.servers.values()) yield* step
      }))
      this.bury()
    } finally {
      this.frame = undefined
    }
  }

  private count(node: Live, { cell, run }: Clocked): Run {
    const now = node.cells[cell] as Countdown
    if (now === null || node.freed) return Effect.void
    touch(node)
    const left = now.left - 1
    node.cells[cell] = left > 0 ? { ...now, left } : now.every > 0 ? { ...now, left: now.every } : null
    return left > 0 ? Effect.void : within(node, () => run)
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Commits
  // -------------------------------------------------------------------------------------------------------------------

  save(): Image {
    const image = (node: Live): Saved => {
      if (!node.touched && node.last) return node.last
      node.touched = false
      return node.last = Object.freeze({
        id: node.id, type: node.kind.key, name: node.name, props: node.props, cells: Object.freeze([...node.cells]),
        children: Object.freeze(node.children.filter(it => !it.freed).map(image)), ...(node.born && { born: node.born })
      })
    }
    const { tick, dt, next, random, roster } = this
    return Object.freeze({
      tick, dt, next, random, roster, root: image(this.root),
      servers: Object.freeze(Object.fromEntries([...this.servers].map(([name, { value }]) => [name, value])))
    })
  }

  /**
   * Go to another commit of this game. Only what differs from where the tree stands is touched. With `decode` the commit
   * is JSON, and the tree has just been opened for it.
   */
  restore(image: Image, decode = false) {
    this.frame = undefined
    this.doomed = []
    this.waiting.length = 0
    this.making = 0
    this.running = undefined
    this.depth = 0
    this.reading = false
    if (decode || this.fits(this.root, image.root)) this.put(this.root, image.root, decode)
    else this.now(this.again(undefined, this.root, image.root, false))
    for (const [name, server] of this.servers) {
      const value = image.servers[name]
      server.value = value === undefined ? server.initial() : decode ? server.codec.decode(value, this.services) : value
    }
    const unknown = Object.keys(image.servers).find(name => !this.servers.has(name))
    if (unknown !== undefined) throw new TypeError(`Nothing in this game uses ${unknown}`)
    this.tick = image.tick
    this.dt = image.dt
    this.next = image.next
    this.random = image.random
    this.roster = image.roster
    this.order = undefined
  }

  /** Whether a node can become what was saved by taking its values, without being made again. */
  private fits(node: Live, saved: Saved): boolean {
    if (node.last === saved && !node.touched) return true
    if (node.freed || node.id !== saved.id || node.kind.key !== saved.type || node.props !== saved.props && node.parent?.join) return false
    if (node.join) return true // Members are compared one by one.
    return saved.children.every(child => {
      const own = node.children.find(it => it.name === child.name)
      return own !== undefined && this.fits(own, child)
    })
  }

  /** Make a node a second time, exactly as the first time, then give it what was saved. */
  private again(parent: Live | undefined, old: Live | undefined, saved: Saved, decode: boolean): Run<Live> {
    if (old) this.end(old)
    this.next = saved.id
    this.tick = saved.born!.tick
    this.random = saved.born!.random
    const kind = old?.kind
    const codec = kind?.props
    const props = decode && codec ? jsonOf(codec).decode(saved.props) : saved.props
    const made = parent ? parent.join!(props)
      : Effect.tap(this.mount(kind!, saved.name, props, undefined), root => Effect.sync(() => { this.root = root }))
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
    node.cells = saved.cells.map((value, i) => {
      if (!decode) return value
      const codec = node.codecs[i]
      return codec ? codec.decode(value, this.services) : freeze(value)
    })
    if (node.join) this.members(node, saved, decode)
    else {
      for (const child of saved.children) {
        const own = node.children.find(it => it.name === child.name && !it.freed)
        if (!own) throw new TypeError(`${pathOf(node)} has no ${child.name}`)
        this.put(own, child, decode)
      }
      for (const own of node.children) {
        if (!own.freed && !saved.children.some(child => child.name === own.name)) this.end(own)
      }
    }
    node.touched = decode
    node.last = decode ? undefined : saved
  }

  private members(group: Live, saved: Saved, decode: boolean) {
    const had = new Map(group.children.map(it => [it.id, it]))
    const kept = saved.children.map(member => {
      const own = had.get(member.id)
      if (own && !decode && this.fits(own, member)) {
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
  encode(): unknown {
    const write = (path: string, codec: Codec | undefined, value: unknown) => {
      try {
        return codec ? codec.encode(value) : plain(value)
      } catch (cause) {
        throw new NodeFailed({ node: path, cause })
      }
    }
    const image = (node: Live): unknown => ({
      id: node.id, type: node.kind.key, name: node.name,
      props: node.parent && !node.parent.join ? null
        : write(pathOf(node), node.kind.props && jsonOf(node.kind.props), node.props),
      cells: node.cells.map((value, i) => write(pathOf(node), node.codecs[i], value)),
      children: node.children.filter(it => !it.freed).map(image), ...(node.born && { born: node.born })
    })
    const { tick, dt, next, random, roster } = this
    return {
      tick, dt, next, random, roster, root: image(this.root),
      servers: Object.fromEntries([...this.servers].map(([name, { codec, value }]) => [name, write(name, codec, value)]))
    }
  }

  /** A tree that stands at a commit: this one, or another that goes there. */
  lease(view: View<unknown>): Tree {
    if (this.at === view) return this
    const other = this.other ??= opened(this.root.kind, this.root.props, this.given, { dt: view.image.dt, ...view.image.root.born! })
    if (other.at !== view) {
      other.at = undefined
      other.restore(view.image)
      other.at = view
    }
    return other
  }

  /** Read without changing anything. */
  read<A>(node: Live, effect: (shape: never) => A | Run<A>): A {
    const before = this.reading
    this.reading = true
    try {
      return this.now(within(node, () => {
        const made = effect(node.shape!.of as never)
        return Effect.isEffect(made) ? made as Run<A> : Effect.succeed(made)
      })) as A
    } finally {
      this.reading = before
    }
  }
}

const waits = "A node cannot wait, because a tick has to end and a rollback cannot save what waits. " +
  "Use Node.after, Node.every or Node.timer"

const isJson = Schema.is(Schema.Json)
/** Without a schema, a value is saved as it is, so JSON must hold it. */
function plain(value: unknown) {
  if (value === undefined) return null
  if (isJson(value)) return value
  throw new TypeError("JSON does not hold this value. Give Node.state a `schema`, or the node a schema for its `props`")
}

/** Build a tree from nothing. */
export function opened(
  kind: Kind, props: unknown, services: Context.Context<never>, options: Start
): Tree {
  const tree = new Tree(services, options)
  tree.root = tree.now(tree.mount(kind, kind.key, props, undefined))
  return tree
}

/** The game at one tick, as a view or a test reads it. */
export class View<out Shape> {
  /** @internal */
  constructor(readonly tree: Tree, readonly image: Image) {}
  /**
   * Read what the root offers, as it was at this tick. Reading cannot change the game.
   */
  read<A>(what: (root: Shape) => A | Effect.Effect<A, never, any>): A {
    const tree = this.tree.lease(this)
    return tree.read(tree.root, what as never)
  }
}

const counter = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const saved: Schema.Codec<Saved> = Schema.Struct({
  id: counter, type: Schema.String, name: Schema.String, props: Schema.Json, cells: Schema.Array(Schema.Json),
  children: Schema.Array(Schema.suspend((): Schema.Codec<Saved> => saved)),
  born: Schema.optionalKey(Schema.Struct({ tick: counter, random: counter }))
})
export const image = Schema.Struct({
  tick: counter, dt: Schema.Finite, next: counter, random: counter, roster: Schema.Array(Schema.String),
  servers: Schema.Record(Schema.String, Schema.Json), root: saved
})

/**
 * What a handler is given and what it hands back.
 *
 * Handlers run on every scene on every tick, and most use one or two of the things `$` offers. So the links of a
 * transition are instances of one class, and a run allocates only what its handler touched.
 */
import type { Pressable } from "../../input/actions.js"
import {
  byText, draw, dueIn, type Fact, type Live, type Model, placeOf, type Reads, type Record_, type Timer, type Transition,
  type Turn as Turn_
} from "./records.js"

export interface Mail {
  readonly to: Live
  readonly label: string
  readonly run: NonNullable<Record_["step"]>
  readonly from: string | null
  readonly body: unknown
}

export interface Draft {
  readonly model: unknown
  readonly timers: readonly Timer[]
  readonly mail: readonly Mail[]
  readonly facts: readonly Fact[]
  /** Local tier only: Effects and command tickets to start. */
  readonly effects: readonly unknown[]
  /** Local tier only: feeds to open, or to cancel when the stream is null. */
  readonly feeds: readonly { readonly key: string; readonly stream: unknown | null }[]
  /** Local tier only: input raised in place of a device. */
  readonly presses: readonly Pressable[]
  /** Simulation tier only: edits of this scene's ECS world, applied once the transition is accepted. */
  readonly writes: readonly ((world: never) => undefined)[]
  /** How many transitions this one was built from. The handler keeps one chain, so the last link counts them all. */
  readonly depth: number
}

export const DraftOf = Symbol.for("arcadekit/kernel/Draft")
export const draftOf = (value: unknown) => (value as { readonly [DraftOf]?: Draft } | null)?.[DraftOf]

const none: readonly never[] = Object.freeze([])

/** The transition a handler starts from: this node as it stands, with nothing sent yet. */
export const blank = (model: unknown, timers: readonly Timer[]): Draft => ({
  model, timers, mail: none, facts: none, effects: none, feeds: none, presses: none, writes: none, depth: 0
})

/** The children of a node. A session node stands for the simulation inside it, so its own children answer in its place. */
const under = (live: Live): readonly Live[] =>
  live.children.flatMap(child => child.session === undefined ? [child] : child.children)

/** The reader's children, then each ancestor's children, nearest first, then the root. The reader is never an answer. */
function lookup(reader: Live, name: string): readonly Live[] {
  const self = placeOf(reader)
  const answers = (live: Live) => live.scene.name === name && placeOf(live) !== self
  for (let at: Live | undefined = reader; at; at = at.parent) {
    const found = under(at).filter(answers)
    if (found.length > 0) return found
    if (!at.parent && answers(at)) return [at]
  }
  return []
}

/** What a scene shows the others: its `shares`, the only public projection of its model and props, or its model. */
export const sharing = ({ scene, props }: Pick<Live, "scene" | "props">, model: unknown) =>
  scene.shares ? scene.shares({ model, props }) : model

/**
 * The reads of one node. It is looked for at each read, because most views and handlers read nothing. `was` reads a
 * scene as the tick before showed it.
 */
export function readsOf(
  reader: () => Live | undefined, read: (target: Live) => unknown, was?: (target: Live) => unknown
): Reads {
  const one = (answer: (target: Live) => unknown): Reads["get"] => (scene, key) => {
    const from = reader()
    const target = from && lookup(from, scene).find(it => key === undefined || it.node.key === key)
    return target && answer(target)
  }
  return {
    get: one(read),
    all: scene => {
      const from = reader()
      return new Map(from && lookup(from, scene).map(it => [it.node.key, read(it)]))
    },
    ...(was && { was: one(was) })
  }
}

/** One handler call: everything the links it builds have in common. */
export interface Call {
  readonly live: Live
  readonly tick: number
  readonly dt: number
  readonly roster: readonly string[]
  /** This tier's own nodes, which are the ones that can hear what a scene emits. */
  readonly here: readonly Live[]
  readonly body: unknown
  readonly from: string | null
  readonly player: string | null
  /** The node's stream, which a draw advances. */
  readonly own: { random: number }
  readonly world: () => unknown
  /** What a read of one scene answers, as of the start of this round. */
  readonly read: (target: Live) => unknown
  /** The reads of one node in the tree the player is shown. */
  readonly predicted: (live: Live) => Reads
  readonly value: (live: Live, action: string) => number
  readonly valueOf: (live: Live, player: string, action: string) => number
  readonly checkpointOf: ((path: string) => string | undefined) | undefined
  /** Every transition the handler built, so one it branched off and threw away cannot pass unnoticed. */
  built: number
}

class Step implements Transition {
  readonly draft: Draft
  readonly call: Call
  constructor(draft: Draft, call: Call) {
    this.draft = draft
    this.call = call
  }
  get [DraftOf]() {
    return this.draft
  }
  get model() {
    return this.draft.model
  }
  next(change: Partial<Draft>): Transition {
    this.call.built++
    return new Step({ ...this.draft, ...change, depth: this.draft.depth + 1 }, this.call)
  }
  without(key: string) {
    return this.draft.timers.filter(timer => timer.key !== key)
  }
  set(model: unknown) {
    return this.next({ model })
  }
  evolve(patch: Readonly<Record<string, unknown>>) {
    const previous = this.draft.model as Readonly<Record<string, unknown>>
    const model = { ...previous }
    for (const field of Object.keys(patch)) {
      const change = patch[field]
      const value = typeof change === "function" ? (change as (value: unknown) => unknown)(previous[field]) : change
      // Defined only when it is new, so that a field named `__proto__` is data here as well.
      if (Object.hasOwn(model, field)) (model as Record<string, unknown>)[field] = value
      else Object.defineProperty(model, field, { value, enumerable: true, configurable: true, writable: true })
    }
    return this.next({ model })
  }
  emit(tag: string, body: unknown = null) {
    const { live, here } = this.call, { facts, mail } = this.draft
    const { name } = live.scene, on = `${name}.${tag}`
    const heard = here.flatMap((to): Mail[] => {
      const run = to.scene.on?.[on]
      const hears = run && to.scene.uses?.includes(name) && lookup(to, name).includes(live)
      return hears ? [{ to, label: on, run, from: live.node.key, body }] : []
    })
    return this.next({ facts: [...facts, { scene: name, key: live.node.key, tag, body }], mail: [...mail, ...heard] })
  }
  send(scene: string, tag: string, body: unknown = null, key?: string) {
    const { mail } = this.draft
    const to = lookup(this.call.live, scene).find(it => key === undefined || it.node.key === key)
    if (to?.remote !== undefined) {
      throw new TypeError(`${this.call.live.scene.name} cannot send ${tag} to ${scene}, which is in a simulation. Press its input with $.press`)
    }
    const run = to?.scene.update?.[tag]
    return this.next(to && run ? { mail: [...mail, { to, label: tag, run, from: null, body }] } : {})
  }
  after(key: string, ticks: number, tag: string, body?: unknown) {
    const due = dueIn(this.call.tick, ticks)
    return this.next({
      timers: [...this.without(key), { key, due, tag, ...(body !== undefined && { body }) }]
        .sort((a, b) => byText(a.key, b.key))
    })
  }
  cancel(key: string) {
    return this.next({ timers: this.without(key) })
  }
  run(effect: unknown) {
    return this.next({ effects: [...this.draft.effects, effect] })
  }
  watch(key: string, stream: unknown) {
    return this.next({ feeds: [...this.draft.feeds, { key, stream }] })
  }
  press(input: Pressable) {
    return this.next({ presses: [...this.draft.presses, input] })
  }
  unwatch(key: string) {
    return this.next({ feeds: [...this.draft.feeds, { key, stream: null }] })
  }
  write(change: (world: never) => undefined) {
    return this.next({ writes: [...this.draft.writes, change] })
  }
}

export class Turn extends Step implements Turn_ {
  get #reads() {
    return readsOf(() => this.call.live, this.call.read)
  }
  get key() {
    return this.call.live.node.key
  }
  get props(): Model {
    return this.call.live.props
  }
  get tick() {
    return this.call.tick
  }
  get dt() {
    return this.call.dt
  }
  get body() {
    return this.call.body
  }
  get from() {
    return this.call.from
  }
  get player() {
    return this.call.player
  }
  get seat() {
    const { player, roster } = this.call
    return player === null ? 0 : Math.max(0, roster.indexOf(player))
  }
  get world() {
    return this.call.world()
  }
  get roster() {
    return this.call.roster
  }
  input(action: string) {
    return this.call.value(this.call.live, action)
  }
  inputOf(player: string, action: string) {
    return this.call.valueOf(this.call.live, player, action)
  }
  get(scene: string, key?: string) {
    return this.#reads.get(scene, key)
  }
  all(scene: string) {
    return this.#reads.all(scene)
  }
  get predicted() {
    return this.call.predicted(this.call.live)
  }
  random() {
    const [value, next] = draw(this.call.own.random)
    this.call.own.random = next
    return value
  }
  /** A session is a child of this node, so one name of its own `children` addresses it. */
  checkpoint(name: string) {
    const child = this.call.live.children.find(it => it.slot === name && it.session !== undefined)
    return child && this.call.checkpointOf?.(child.node.path)
  }
}

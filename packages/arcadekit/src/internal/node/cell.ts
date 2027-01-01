/** What a node holds and offers: its state, its signals and a reference to it. */
import * as Effect from "effect/Effect"
import { freeze, freezeState } from "../data.js"
import { type Channel, type Codec, type Listener, inPlace, type Live, mark, pathOf, reach, recall, touch, valueOf, write } from "./tree.js"

/** A value a node owns. */
export interface State<in out A> {
  readonly get: Effect.Effect<A>
  readonly set: (value: A) => Effect.Effect<void>
  readonly update: (change: (value: A) => A) => Effect.Effect<void>
}

/** Declare a cell of the node that is being made. What it holds is frozen, also when it comes from a checkpoint. */
export function cellOf<A>(node: Live, initial: A, codec?: Codec): State<A> & { readonly at: number } {
  if (node.shape) throw new TypeError(`${pathOf(node)} is made, so it cannot declare more state`)
  // A page is never saved, so its state may be anything, such as a loaded picture.
  const kept = node.tree.page ? (value: A) => value : freezeState
  const at = node.cells.push(kept(initial)) - 1
  mark(node, at)
  node.codecs.push(codec && { encode: codec.encode, decode: (json, services) => freeze(codec.decode(json, services)) })
  const put = (value: A, guess = node.tree.guess) => {
    // Also for the value that it has already, or a `make` would fail or not by what it finds.
    if (node.tree.making > 0) reach(node, "Changing", node.reads[at])
    // A guess that says what was known already changes nothing, and a fact that says what was guessed confirms it.
    if (Object.is(value, node.cells[at])) {
      if (!guess) mark(node, at, guess)
      return
    }
    touch(node)
    // It is written first, because that keeps what was there and whether it was a guess.
    write(node, at, kept(value))
    mark(node, at, guess)
  }
  const now = () => {
    reach(node, "Reading", node.reads[at])
    recall(node, at)
    return valueOf(node, at) as A
  }
  const get = inPlace(node, Effect.sync(now))
  const changing = (change: () => void) => {
    const effect = Effect.sync(change)
    return node.tree.making > 0 ? inPlace(node, effect, "Changing", node.reads[at]) : effect
  }
  node.reads[at] = get
  return {
    at,
    get,
    set: value => changing(() => put(value)),
    update: change => changing(() => {
      if (node.tree.making > 0) reach(node, "Changing", node.reads[at])
      put(change(now()), node.tree.guess || node.guesses?.has(at))
    })
  }
}

/** Something that happens to a node, for whoever listens. */
export interface Heard<out A> {
  readonly "~arcadekit/Node/Signal": Channel<A>
}

/** Something that happens to a node, which others can hear. */
export interface Signal<in out A> extends Heard<A> {
  /** Tell everyone who listens. All of them have run when this is done. */
  readonly emit: (value: A) => Effect.Effect<void>
}

export const signalOf = <A>(channel: Channel<A>): Signal<A> => ({
  emit: value => Effect.suspend(() => channel.tell(value) as Effect.Effect<void>), "~arcadekit/Node/Signal": channel
})

/** The same event, said in another way. */
export const heardAs = <A, B>({ "~arcadekit/Node/Signal": channel }: Heard<A>, say: (value: A) => B): Heard<B> => ({
  "~arcadekit/Node/Signal": {
    add: (listener: Listener) => channel.add({ ...listener, hear: value => listener.hear(say(value)) })
  } as unknown as Channel<B>
})

/** A node, as data. Keep one in `Node.state` to remember a target. A node that is gone is found nowhere. */
export interface Ref {
  readonly node: number
}
export const refOf = (node: Live): Ref => Object.freeze({ node: node.id })

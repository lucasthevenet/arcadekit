/**
 * Knows whether what runs now follows from a guess, which a rollback may take back: a handler of a predicted signal, what
 * such a handler forks or emits, and a process that has read what the game shows.
 *
 * The page would say so itself. Here it is patched in from outside, because the prototype changes no package.
 */
import { Context, Effect } from "effect"
import { Channel, type Live, type Page, type Run } from "../../../../packages/arcadekit/dist/internal/node/tree.js"
import { Ears, Followed } from "../../../../packages/arcadekit/dist/internal/page/follow.js"

const predicted = new WeakSet<Channel>(), confirmed = new WeakSet<Channel>()
/** What the handler that runs now answers. A process answers nothing. */
let answers: "guess" | "confirmed" | "event" | undefined
/** Who has read what the game shows, and when. */
let looked: { readonly node: Live; readonly tick: number } | undefined

const Guess = Context.Reference<boolean>("prototype/Audio/Guess", { defaultValue: () => false })
const guessing = ({ running, tick }: Live["tree"]) =>
  answers === "guess" || answers === undefined && running !== undefined && looked?.node === running && looked.tick === tick

const { listen } = Ears.prototype, { tell } = Channel.prototype, { at } = Followed.prototype
Ears.prototype.listen = function(this: Ears, ...args) {
  const shown = listen.apply(this, args)
  predicted.add(shown["~arcadekit/Node/Signal"])
  confirmed.add(shown.confirmed["~arcadekit/Node/Signal"])
  return shown
}
Followed.prototype.at = function(this: Followed) {
  const { running, tick } = this.match.node.tree
  if (running) looked = { node: running, tick }
  return at.call(this)
}
Channel.prototype.tell = function(this: Channel, ...args): Run {
  const told = tell.apply(this, args)
  return Effect.suspend(() => {
    const before = answers, node = this.of?.node
    if (predicted.has(this)) answers = "guess"
    else if (confirmed.has(this)) answers = "confirmed"
    else if (node && guessing(node.tree)) answers = "guess"
    else answers = before === "confirmed" ? before : "event"
    return Effect.ensuring(told, Effect.sync(() => { answers = before }))
  })
}

/** What a guess forks is a guess too. */
const carrying = new WeakSet<Page>()
export function carry(page: Page, { tree }: Live) {
  if (carrying.has(page)) return
  carrying.add(page)
  const { fork } = page
  Object.assign(page, {
    fork: ((node, effect) => fork(node, guessing(tree) ? Effect.provideService(effect, Guess, true) : effect)) satisfies Page["fork"]
  })
}

/** Whether a handler runs for something no rollback takes back, also when the node that said it is gone by now. */
export const settled = () => answers === "confirmed"

export const refuseGuess = (name: string, { tree }: Live) => Effect.map(Guess, forked => {
  if (forked || guessing(tree)) {
    throw new TypeError(
      `${name} would play for a tick that a rollback can take back. Connect to the \`confirmed\` of the signal, or read with \`Node.confirmed\``
    )
  }
})

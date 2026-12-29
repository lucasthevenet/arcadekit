/** What the standalone page runs. `?host=bare` ticks by hand, and `?host=room` plays in a room of the server. */
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { PageView, seen } from "./attention.ts"

const host = new URLSearchParams(location.search).get("host"), main = document.querySelector("main")!
// The ticks that ran inside of the event that hid the page, and the listeners of that event which are still there.
const told = { inEvent: [] as number[], listeners: 0 }
Object.assign(window, { seen, told })
let before = 0
document.addEventListener("visibilitychange", () => { before = seen.tick }, { capture: true })
window.addEventListener("visibilitychange", () => { if (document.hidden) told.inEvent.push(seen.tick - before) })
const { addEventListener, removeEventListener } = document
document.addEventListener = (...given: Parameters<typeof addEventListener>) => {
  if (given[0] === "visibilitychange") told.listeners++
  addEventListener.apply(document, given)
}
document.removeEventListener = (...given: Parameters<typeof removeEventListener>) => {
  if (given[0] === "visibilitychange") told.listeners--
  removeEventListener.apply(document, given)
}

const options = { props: { room: host === "room" } }
const frame = Effect.callback<void>(resume => { requestAnimationFrame(() => resume(Effect.void)) })
/** A host that gives no last ticks. It stops with the focus, because a frame can fall between that and the page being hidden. */
const bare = Effect.gen(function*() {
  const page = yield* Browser.attach(PageView, main, options)
  return yield* Effect.forever(Effect.andThen(frame, Effect.suspend(() => document.hasFocus() ? page.tick : Effect.void)))
})
Effect.runFork(Effect.gen(function*() {
  if (host === "bare") return yield* bare
  return yield* Browser.run(PageView, main, options)
}).pipe(Effect.scoped, Effect.provideService(Session.Transport, { connect: () => Transport.connect(`ws://${location.host}/play`) })))

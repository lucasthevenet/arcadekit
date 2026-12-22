/** Two clients and their authority in one process. One frame arrives three ticks late, and everybody still agrees. */
import { Effect } from "effect"
import { Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Car, Dash, Pad, TrackLogic } from "./multiplayer.ts"

const wire = { match: "practice", signature: "race/1" }
const [coral, mint] = [Player.Id.make("0"), Player.Id.make("1")]
const drive = { actions: { [Pad.move.id]: 1 }, groups: [], messages: [] }

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackLogic, { room: wire.match, seats: 2 }), wire)
  const join = (player: string, link: Transport.Connection, server: Transport.Connection) =>
    Effect.gen(function*() {
      yield* (yield* host.admit({ player })).serve(server)
      return yield* SessionHost.join(TrackLogic, link, { ...wire, player })
    })

  const near = yield* Transport.pair(), far = yield* Transport.pair()
  // Hold back the first frame Mint sends.
  let late: string | undefined
  const slow = {
    ...far[0],
    send: (packet: string) => late === undefined ? Effect.sync(() => { late = packet }) : far[0].send(packet)
  }
  const a = yield* join(coral, near[0], near[1])
  const b = yield* join(mint, slow, far[1])

  const tick = Effect.gen(function*() {
    yield* a.tick(drive)
    yield* b.tick(drive)
    yield* host.advance()
    // Let both readers take what the host just sent.
    yield* Effect.sleep(1)
    yield* a.settle
    yield* b.settle
  })
  b.session.send(mint, Car, new Dash(), mint)
  for (let i = 0; i < 4; i++) yield* tick
  console.log("Coral predicted Mint at", a.session.model(Car, mint)?.x)

  yield* far[0].send(late!)
  for (let i = 0; i < 4; i++) yield* tick
  console.log("Rollbacks on the host:", host.session.progress().rollbacks)
  console.log("Coral corrected Mint to", Session.at(a.session.confirmed).model(Car, mint)?.x)

  const final = host.session.checkpoint()
  if (final !== a.session.checkpoint() || final !== b.session.checkpoint()) throw new Error("The players diverged")
  console.log("All three agree on tick", host.session.confirmed.tick)
})))

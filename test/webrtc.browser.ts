import { Effect, Layer, type Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Car, Pad, Track, TrackGame } from "./fixtures/multiplayer/multiplayer.ts"

declare global {
  function exchange(invite: string): Promise<string>
  function invited(): Promise<string>
  function reply(answer: string): Promise<void>
}

const room = "duel"
const signature = "duel/1"
const match = Session.online(TrackGame, { room, seats: 2 })

const invite = (options?: Transport.PeerOptions) =>
  Transport.invite(text => Effect.promise(() => exchange(text)), options)
const accept = (options?: Transport.PeerOptions) =>
  Effect.flatMap(Effect.promise(() => invited()), text =>
    Transport.accept(text, answer => Effect.promise(() => reply(answer)), options))

const CarScreen = Browser.node(Car, (h, { player }) =>
  h.output.attr("id", "car-" + player).children(String(h.confirmed(car => car.x))))
const TrackScreen = Browser.node(Track, h => h.section(h.nodes(CarScreen)))

class Page extends Node.Service<Page>()("Page", {
  make: () => Effect.map(Session.add("Match", match), match => ({ match }))
}) {}
const PageView = Browser.node(Page, (h, { match }) => Effect.map(match.link, ({ status }) =>
  h.main(h.p.attr("id", "link").children(status), h.session(match, TrackScreen))))

const hosted = Effect.gen(function*() {
  const host = yield* SessionHost.host(match, { match: room, signature })
  const own = yield* Effect.orDie(host.admit({ player: "0" }))
  const rival = yield* Effect.orDie(host.admit({ player: "1" }))
  const [here, there] = yield* Transport.pair()
  yield* own.serve(there)
  yield* rival.serve(yield* invite())
  yield* Effect.forkScoped(SessionHost.pace(host))
  return { connection: here, member: "0", signature }
})

const joined = Effect.map(accept(), connection => ({ connection, member: "1", signature }))

export function play(role: "host" | "guest") {
  const join = () => role === "host" ? hosted : joined
  Effect.runFork(Effect.scoped(Browser.run(PageView, document.body, { actions: [Pad] })).pipe(
    Effect.provide(Layer.provide(Input.layerBindings({ key: "webrtc" }), KeyValueStore.layerMemory)),
    Effect.provide(Layer.succeed(Session.Transport)(Session.Transport.of({ join })))
  ))
}

const run = <A, E>(work: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(Effect.timeout(work, "20 seconds")))

export const sender = (limit: number, count: number) => run(Effect.gen(function*() {
  const link = yield* invite({ maxPacketBytes: limit, capacity: count })
  const heard = yield* link.receive
  yield* link.send("from the host")
  const refused = yield* Effect.flip(link.send("x".repeat(limit + 1)))
  for (let i = 0; i < count; i++) yield* link.send(String(i).padEnd(limit, "."))
  return { heard, refused: refused.reason }
}))

/** Break the next connection of this page the way Chromium does now and then. */
export function breakNextConnection() {
  const Working = RTCPeerConnection
  globalThis.RTCPeerConnection = class extends Working {
    constructor(configuration?: RTCConfiguration) {
      super(configuration)
      globalThis.RTCPeerConnection = Working
    }
    override setLocalDescription(): Promise<void> {
      return Promise.reject(new DOMException("Fingerprint provided but no identity available.", "OperationError"))
    }
  }
}

const endedWithoutReading = (link: Transport.Connection) =>
  Effect.flip(Effect.forever(Effect.andThen(link.send("still here"), Effect.sleep(10))))

export const receiver = (count: number) => run(Effect.gen(function*() {
  const link = yield* accept({ capacity: count })
  yield* link.send("from the guest")
  const heard = yield* link.receive
  yield* endedWithoutReading(link)
  const packets: string[] = []
  const ended = yield* Effect.flip(Effect.forever(Effect.flatMap(link.receive, packet =>
    Effect.sync(() => { packets.push(packet) }))))
  return { heard, numbers: packets.map(packet => parseInt(packet)), ended: ended.reason }
}))

export const unreadable = (text: string) => run(Effect.gen(function*() {
  let answered = false
  const guest = yield* Effect.flip(Transport.accept(text, () => Effect.sync(() => { answered = true })))
  const host = yield* Effect.flip(Transport.invite(() => Effect.succeed(text), { gatherTimeoutMs: 10 }))
  return { guest: guest.reason, host: host.reason, answered }
}))

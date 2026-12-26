/**
 * A page in a room for two whose other member the test plays. The page is member "0". Member "1" is the authority and
 * moves only when the test beats the room. A packet takes two beats each way, so the page predicts several ticks ahead
 * of what the room has confirmed.
 */
import { Effect, Layer, type Scope } from "effect"
import { Input, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import type { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

const latency = 2

type HostOf<M> = M extends Session.Child<infer S> ? SessionHost.Host<never, never, S> : never

export interface Room<Root = unknown, M = Session.Child> {
  readonly story: Story.Local<Root>
  readonly host: HostOf<M>
  /** Run ticks of the room, in each of which the rival sends this frame, and deliver every packet that is due. */
  readonly beat: (times?: number, rival?: Input.Frame) => Effect.Effect<void>
  /** Run ticks of the page, each followed by one of the room. */
  readonly play: (ticks: number) => Effect.Effect<void, never, Scope.Scope>
  /** How often the page has joined the room and left it. */
  readonly links: () => { readonly joined: number; readonly left: number }
}

type Page<Root> = Effect.Effect<Story.Local<Root>, never, Scope.Scope | Session.Transport>

/** Open the page, let it run in step with the room for a while, and hand both to the test. */
export function inRoom<Root, const M extends Session.Child>(
  match: M, page: Page<Root>,
  test: (room: Room<Root, M>) => Effect.Effect<void, unknown, Scope.Scope | Session.Transport>
): Promise<void> {
  let host: SessionHost.Host | undefined, joined = 0, left = 0, now = 0
  /** One direction of the link: what was sent, and what arrives by this beat. */
  const direction = () => {
    const sent: { readonly due: number; readonly arrive: Effect.Effect<void, Transport.Failure> }[] = []
    return {
      over: (link: Transport.Connection): Transport.Connection => ({
        ...link, send: packet => Effect.sync(() => void sent.push({ due: now + latency, arrive: link.send(packet) }))
      }),
      deliver: Effect.gen(function*() {
        while (sent.length > 0 && sent[0]!.due <= now) yield* Effect.ignore(sent.shift()!.arrive)
        // Both ends read in fibers of their own, which run while the test yields.
        for (let i = 0; i < 5; i++) yield* Effect.yieldNow
      })
    }
  }
  const up = direction(), down = direction()
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () => Effect.gen(function*() {
      joined++
      yield* Effect.addFinalizer(() => Effect.sync(() => void left++))
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      host = yield* SessionHost.host(match, { match: "room", signature: "test", authority: "1" }) as
        Effect.Effect<SessionHost.Host, never, Scope.Scope>
      yield* host.serve("0", down.over(there))
      return { connection: up.over(here), member: "0", signature: "test" }
    })
  }))
  const beat = (times = 1, rival: Input.Frame = Input.neutral) => Effect.gen(function*() {
    for (let i = 0; i < times; i++) {
      now++
      yield* up.deliver
      yield* Effect.orDie(host!.advance({ "1": rival }))
      yield* down.deliver
    }
  })
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* page
    for (let i = 0; host === undefined; i++) {
      // The page joins within a tick or two. One that never does fails here, or it would tick for ever.
      if (i === 200) throw new Error("The page never joined the room")
      yield* story.tick()
      yield* Effect.sleep("1 millis")
    }
    const play = (ticks: number) => Effect.gen(function*() {
      for (let i = 0; i < ticks; i++) {
        yield* Effect.orDie(story.tick())
        yield* beat()
      }
    })
    yield* play(30)
    yield* test({ story, host: host as HostOf<M>, beat, play, links: () => ({ joined, left }) })
  })).pipe(Effect.provide(layer)) as Effect.Effect<void>)
}

/** A frame in which one button goes down. */
export const pressing = ({ id }: Input.Action): Input.Frame =>
  ({ actions: { [id]: { held: true, pressed: true } }, groups: [], messages: [] })

/** The values of a list without the ones that repeat the value before them. */
export const changes = <A>(list: readonly A[]): readonly A[] =>
  list.filter((value, i) => i === 0 || value !== list[i - 1])

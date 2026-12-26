/** Requests and long-lived feeds of a page: which answers a node still hears, and what stops when the node ends. */
import { Deferred, Effect, Layer, Queue, References, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Session } from "arcadekit"
import { Command } from "arcadekit/commands"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

/** Time for what was started outside the tick to answer. */
const moment = Effect.sleep("10 millis")

/** What a node heard, in order. */
const notes = Effect.gen(function*() {
  const heard = yield* Node.state<readonly string[]>([])
  return { heard: heard.get, note: (from: string) => heard.update(heard => [...heard, from]) }
})
type Note = (from: string) => Effect.Effect<void>

/** Tells the node above whatever comes down a line, for as long as this node is there. */
class Feed extends Node.Service<Feed>()("Feed", {
  make: ({ from, line, note }: { readonly from: string; readonly line: Queue.Dequeue<void>; readonly note: Note }) =>
    Node.fork(Stream.runForEach(Stream.fromQueue(line), () => note(from)))
}) {}

/** Waits for one answer. Whoever wants another one frees it. */
class Request extends Node.Service<Request>()("Request", {
  make: ({ answer, note }: { readonly answer: Effect.Effect<string>; readonly note: Note }) =>
    Node.fork(Effect.flatMap(answer, note))
}) {}

describe("requests with a schedule", () => {
  /** A radio that notes what it hears. It asks what a case gives for a route, beside a feed. */
  const radio = (asks: (route: string) => readonly Command.Request<string>[]) => Effect.gen(function*() {
    const beats = yield* Queue.make<void>()
    class Radio extends Node.Service<Radio>()("Radio", {
      make: Effect.fnUntraced(function*() {
        const { heard, note } = yield* notes, routes = yield* Queue.make<string>()
        yield* Feed.add("Station", { from: "station", line: beats, note })
        yield* Node.fork(Effect.gen(function*() {
          const owner = yield* Command.open<string>(from => Effect.runSync(note(from)))
          yield* Effect.forever(Effect.flatMap(Queue.take(routes), route =>
            Effect.orDie(Effect.forEach(asks(route), request => owner.run(request)))))
        }))
        return { heard, tune: (route: string) => Queue.offer(routes, route) }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Radio, h => h.p.children("radio")))
    return {
      beats,
      tick: story.tick,
      tune: (route: string) => Effect.andThen(story.click(Radio, radio => radio.tune(route)), moment),
      heard: story.read(radio => radio.heard)
    }
  })
  const asking = (answer: Effect.Effect<string>, schedule = Command.latest("route")) =>
    Command.make("ask", answer).pipe(schedule)

  it("keep one lane per key, so a newer request replaces the answer of an older one and of no other", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const marsh = yield* Deferred.make<string>(), tide = yield* Deferred.make<string>()
      const { beats, heard, tick, tune } = yield* radio(route => route === "Marsh"
        ? [asking(Deferred.await(marsh)), asking(Deferred.await(tide), Command.latest("tide"))]
        : [asking(Effect.succeed("clear"))])
      yield* tune("Marsh")
      yield* tick()
      yield* tune("Ridge")
      // The Marsh answer belongs to a lane that Ridge replaced, so the radio hears nothing of it.
      yield* Deferred.succeed(marsh, "fog")
      yield* Deferred.succeed(tide, "high tide")
      yield* Queue.offer(beats, undefined)
      yield* moment
      yield* tick(2)
      expect((yield* heard).toSorted()).toEqual(["clear", "high tide", "station"])
    }))))

  it("end on the newest of two answers that are there the moment they are asked for", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const { heard, tick, tune } = yield* radio(() => [
        asking(Effect.succeed("high tide"), Command.latest("tide")),
        asking(Effect.succeed("fog")),
        asking(Effect.succeed("clear"))
      ])
      yield* tune("Marsh")
      yield* tick(2)
      expect((yield* heard).at(-1)).toBe("clear")
      expect(yield* heard).toContain("high tide")
    }))))

  it.each([
    ["serial", Command.serial("route")],
    ["parallel", Command.parallel("route", { limit: 2 })],
    ["dropWhileBusy", Command.dropWhileBusy("route")]
  ])("hear an answer as well as the next one with %s", (_, schedule) =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const marsh = yield* Deferred.make<string>()
      const { heard, tick, tune } = yield* radio(route =>
        [asking(route === "Marsh" ? Deferred.await(marsh) : Effect.succeed("clear"), schedule)])
      yield* tune("Marsh")
      yield* tick()
      yield* Deferred.succeed(marsh, "fog")
      yield* moment
      yield* tune("Ridge")
      yield* tick(2)
      expect(yield* heard).toEqual(["fog", "clear"])
    }))))
})

describe("a request that is a node", () => {
  class Radio extends Node.Service<Radio>()("Radio", {
    make: Effect.fnUntraced(function*() {
      const { heard, note } = yield* notes
      const requests = yield* Node.group("Requests", Request)
      const drop = requests.free()
      return { heard, drop, ask: (answer: Effect.Effect<string>) => Effect.andThen(drop, requests.spawn({ answer, note })) }
    })
  }) {}
  const open = Story.run(Browser.node(Radio, h => h.p.children("radio")))

  it("says nothing once another one took its place, though no tick has passed since", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* open, fog = yield* Deferred.make<string>()
      yield* story.click(Radio, radio => radio.ask(Deferred.await(fog)))
      yield* story.tick()
      yield* story.click(Radio, radio => radio.ask(Effect.succeed("clear")))
      yield* moment
      yield* Deferred.succeed(fog, "fog")
      yield* moment
      yield* story.tick(2)
      expect(yield* story.read(radio => radio.heard)).toEqual(["clear"])
    }))))

  it("says nothing once it is replaced, whenever in the tick its answer comes", () =>
    Effect.runPromise(Effect.gen(function*() {
      let cancelled = false
      // The answer comes one step later each time, until its request is cancelled before it could answer.
      for (let late = 0; !cancelled; late++) {
        yield* Effect.scoped(Effect.gen(function*() {
          const story = yield* open, begun = yield* Deferred.make<void>()
          const fog = Effect.gen(function*() {
            yield* Deferred.await(begun)
            for (let step = 0; step < late; step++) yield* Effect.yieldNow
            return "fog"
          }).pipe(Effect.onInterrupt(() => Effect.sync(() => { cancelled = true })))
          yield* story.click(Radio, radio => radio.ask(fog))
          yield* story.tick()
          yield* Deferred.succeed(begun, undefined)
          // A tick that gives way at every step lets the answer in between any two of them.
          yield* Effect.provideService(story.tick(), References.MaxOpsBeforeYield, 1)
          yield* story.click(Radio, radio => radio.ask(Effect.succeed("clear")))
          yield* moment
          yield* story.tick()
          // The older answer is heard before the newer request or not at all.
          const heard = yield* story.read(radio => radio.heard)
          expect([["clear"], ["fog", "clear"]], `${late} steps`).toContainEqual(heard)
          if (cancelled) expect(heard).toEqual(["clear"])
        }))
      }
    })))

  it("lets go of what it holds when it ends", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let live = 0
      const held = Effect.acquireRelease(Effect.sync(() => { live++ }), () => Effect.sync(() => { live-- }))
      const story = yield* open
      yield* story.click(Radio, radio => radio.ask(Effect.scoped(Effect.andThen(held, Effect.never))))
      yield* story.tick(2)
      expect(live).toBe(1)
      yield* story.click(Radio, radio => radio.drop)
      yield* story.tick()
      expect(live).toBe(0)
    }))))
})

describe("a feed that is a node", () => {
  /** One feed that can be opened and closed, and a count of what it said in this life. */
  class Beat extends Node.Service<Beat>()("Beat", {
    make: Effect.fnUntraced(function*({ line }: { readonly line: Stream.Stream<void> }) {
      const pulse = yield* Node.state(0)
      yield* Node.fork(Stream.runForEach(line, () => pulse.update(n => n + 1)))
      return { pulse: pulse.get }
    })
  }) {}
  class Shell extends Node.Service<Shell>()("Shell", {
    make: Effect.fnUntraced(function*() {
      const beats = yield* Node.group("Beat", Beat)
      return { open: (line: Stream.Stream<void>) => beats.spawn({ line }), close: beats.free() }
    })
  }) {}

  it("stops when the node ends, and the next life starts without what was said before", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const beats = yield* Queue.make<void>()
      let ended = 0
      const line = Stream.ensuring(Stream.fromQueue(beats), Effect.sync(() => { ended++ }))
      const story = yield* Story.run(Browser.node(Shell, h => h.div()))
      const pulse = story.look(Beat, beat => beat.pulse)
      const say = Effect.gen(function*() {
        yield* Queue.offer(beats, undefined)
        yield* moment
        yield* story.tick(2)
      })
      yield* story.click(Shell, shell => shell.open(line))
      yield* story.tick(2)
      yield* say
      expect(yield* pulse).toBe(1)

      yield* story.click(Shell, shell => shell.close)
      expect(ended).toBe(1)
      yield* story.tick(2)
      expect(yield* pulse).toBeUndefined()

      // The next life is a new node, so it opens a feed of its own and counts from zero.
      yield* story.click(Shell, shell => shell.open(line))
      yield* story.tick(2)
      yield* say
      expect(yield* pulse).toBe(1)
      expect(ended).toBe(1)
    }))))

  it("says nothing more once it is stopped, though more was already waiting", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const old = yield* Queue.make<void>(), other = yield* Queue.make<void>()
      class Listener extends Node.Service<Listener>()("Listener", {
        make: Effect.fnUntraced(function*() {
          const { heard, note } = yield* notes
          const lines = yield* Node.group("Line", Feed)
          yield* Feed.add("Other", { from: "other", line: other, note })
          // The first word is enough: this feed is replaced, and the other one goes on.
          const once: Note = from => Effect.gen(function*() {
            yield* note(from)
            yield* lines.free()
            yield* lines.spawn({ from: "new", line: old, note })
          })
          return { heard, listen: lines.spawn({ from: "old", line: old, note: once }) }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Listener, h => h.p.children("line")))
      yield* story.click(Listener, listener => listener.listen)
      yield* story.tick(2)

      // Three words of one feed and one of another are waiting when it takes the first of them.
      yield* Queue.offerAll(old, [undefined, undefined, undefined])
      yield* Queue.offer(other, undefined)
      yield* moment
      yield* story.tick(3)
      expect(yield* story.read(listener => listener.heard)).toEqual(["old", "other"])

      // The feed that took its place is heard.
      yield* Queue.offer(old, undefined)
      yield* moment
      yield* story.tick(2)
      expect(yield* story.read(listener => listener.heard)).toEqual(["old", "other", "new"])
    }))))

  it("says nothing while the tick that stopped it is closing a link", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const line = yield* Queue.make<void>(), bell = yield* Queue.make<void>()
      let left = 0
      const Reins = Input.actions("Reins", { Leave: Input.button([Input.key("KeyL")]) })
      class Track extends Node.Service<Track>()("Track", { make: () => Effect.void }) {}
      class Ride extends Node.Service<Ride>()("Ride", {
        make: Effect.fnUntraced(function*({ note }: { readonly note: Note }) {
          yield* Session.add("Track", Session.online(Node.simulation(Track), { room: "track" }))
          yield* Feed.add("Line", { from: "line", line, note })
        })
      }) {}
      class Rider extends Node.Service<Rider>()("Rider", {
        make: Effect.fnUntraced(function*() {
          const { heard, note } = yield* notes, rides = yield* Node.group("Ride", Ride)
          yield* rides.spawn({ note })
          yield* Feed.add("Bell", { from: "bell", line: bell, note })
          yield* Node.connect(Node.pressed(Reins.Leave), () => rides.free())
          return { heard, riding: Effect.map(rides.all, all => all.length > 0) }
        })
      }) {}
      // Leaving the room takes a while, and both feeds hear about it first.
      const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
        join: () => Effect.andThen(
          Effect.addFinalizer(() => Effect.gen(function*() {
            yield* Queue.offer(line, undefined)
            yield* Queue.offer(bell, undefined)
            yield* moment
            left++
          })),
          Effect.never
        )
      }))
      yield* Effect.gen(function*() {
        const story = yield* Story.run(Browser.node(Rider, h => h.p.children("rider")), { actions: [Reins], seats: 2 })
        yield* story.tick(2)
        yield* Queue.offer(line, undefined)
        yield* moment
        yield* story.tick()
        expect(yield* story.read(rider => rider.heard)).toEqual(["line"])

        yield* story.press(1, Reins.Leave)
        expect(left).toBe(1)
        yield* story.tick(2)
        expect(yield* story.read(rider => Effect.all([rider.riding, rider.heard]))).toEqual([false, ["line", "bell"]])
      }).pipe(Effect.provide(transport))
    }))))
})

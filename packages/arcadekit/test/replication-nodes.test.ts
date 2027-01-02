/** The nodes of a match that a page is only shown, which it follows as it does those of a game. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"

/** What a page can know: a hull, and the guns and the balloons on it. Both of those are a `Part`. */
class Hull extends Node.Contract<Hull>()("Hull", { name: Schema.String, x: Schema.Finite }) {}
class Part extends Node.Contract<Part>()("Part", { kind: Schema.Literals(["gun", "balloon"]), count: Schema.Int }) {}
class Rumour extends Node.Contract<Rumour>()("Rumour", { text: Schema.String }) {}
const FleetView = Replica.define({ name: "Fleet", version: 1, nodes: [Hull, Part] })

const Gun = Node.implement(Part, {
  make: Effect.fnUntraced(function*({ rate }: { readonly rate: number }) {
    const shots = yield* Node.state(0)
    yield* Node.process(shots.update(n => n + rate))
    return { kind: Effect.succeed("gun"), count: shots.get }
  })
})
const Balloon = Node.implement(Part, { make: Effect.succeed({ kind: Effect.succeed("balloon"), count: Effect.succeed(9) }) })
/** No contract is for it, so what is on it looks as if it were on the ship itself. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: (props: { readonly rate: number }) => Effect.andThen(Gun.add("Gun", props), Balloon.add("Balloon"))
}) {}
/** What is down there is for the crew alone, and there is no contract for the hold. */
class Hold extends Node.Service<Hold>()("Hold", {
  make: Effect.gen(function*() {
    yield* Replica.visibleTo(({ player }) => player?.slot === 1)
    yield* Gun.add("Smuggled", { rate: 0 })
  })
}) {}

const asked: (Player.Id | null)[] = []
/** Ships hide in the fog between 3 and 6. */
const fog = Replica.perViewer(({ player }) => Effect.sync(() => {
  asked.push(player && player.id)
  return (x: number) => x > 3 && x < 6
}))
const Ship = Node.implement(Hull, {
  make: Effect.fnUntraced(function*({ name, speed }: { readonly name: string; readonly speed: number }) {
    const x = yield* Node.state(0)
    yield* Node.process(x.update(x => x + speed))
    yield* Deck.add("Deck", { rate: speed + 1 })
    yield* Hold.add("Hold")
    yield* Replica.visibleTo(Effect.fnUntraced(function*(viewer) {
      const hidden = yield* fog(viewer)
      return !hidden(yield* x.get)
    }))
    return { name: Effect.succeed(name), x: x.get }
  })
})
class Fleet extends Node.Service<Fleet>()("Fleet", {
  make: Effect.gen(function*() {
    yield* Ship.add("Swift", { name: "Swift", speed: 1 })
    yield* Ship.add("Slow", { name: "Slow", speed: 0 })
  })
}) {}
const FleetGame = Node.simulation(Fleet, { players: 2 })

const made: string[] = []
class PartSight extends Node.Service<PartSight>()("PartSight", {
  make: ({ kind, count }: Node.Observed<typeof Part>) => Effect.succeed({ seen: Effect.all({ kind, count }) })
}) {}
class HullSight extends Node.Service<HullSight>()("HullSight", {
  make: Effect.fnUntraced(function*({ name, x }: Node.Observed<typeof Hull>) {
    made.push(yield* name)
    // It looks below its own hull alone.
    yield* Node.follow(Part, PartSight)
    return { name, x }
  })
}) {}
class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.gen(function*() {
    const match = yield* Replica.watch("Fleet", FleetView, { game: FleetGame })
    yield* Node.follow(Hull, HullSight, { in: match })
    return {
      hulls: match.all(Hull),
      ships: Effect.flatMap(Node.all(HullSight), Effect.forEach(({ name, x }) => Effect.all({ name, x }))),
      parts: Effect.flatMap(Node.all(PartSight), Effect.forEach(({ seen }) => seen))
    }
  })
}) {}
const names = (all: readonly { readonly name: string }[]) => all.map(({ name }) => name)

describe("a node of a match that is only shown", () => {
  it.effect("has a follower for as long as it is shown, and another one when it comes back", () => Effect.gen(function*() {
    made.length = 0
    const story = yield* Story.run(Browser.node(Harbor, h => h.main()))
    yield* story.tick(3)
    expect(names(yield* story.read(page => page.ships))).toEqual(["Swift", "Slow"])
    expect(yield* story.read(page => page.ships)).toEqual(yield* story.read(page => page.hulls))
    yield* story.tick(2)
    expect(names(yield* story.read(page => page.ships))).toEqual(["Slow"])
    yield* story.tick(3)
    // The order is that in which they were first shown.
    expect(names(yield* story.read(page => page.hulls))).toEqual(["Slow", "Swift"])
    expect(made).toEqual(["Swift", "Slow", "Swift"])
  }).pipe(Effect.scoped))

  it.effect("is below the nearest one that is shown, and several classes can be the same to a page", () => Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Harbor, h => h.main()))
    yield* story.tick(2)
    expect(yield* story.read(page => page.parts)).toEqual([
      { kind: "gun", count: 4 }, { kind: "balloon", count: 9 }, { kind: "gun", count: 2 }, { kind: "balloon", count: 9 }
    ])
  }).pipe(Effect.scoped))

  it.effect("hides what is below one that no contract is for, as that one says", () => Effect.gen(function*() {
    const session = yield* Session.run(FleetGame, { people: 2 })
    const guns = (player: string | null) => {
      const packet = Replica.publisher(FleetView, { player, match: "fleet" }).snapshot(session.confirmed)!
      return (JSON.parse(packet).add as readonly unknown[][]).filter(([, , , , fields]) => (fields as { kind?: string }).kind === "gun").length
    }
    expect([guns("0"), guns("1"), guns(null)]).toEqual([2, 4, 2])
  }).pipe(Effect.scoped))

  it.effect("has the same follower as in a match that the page runs, where every node is there", () => Effect.gen(function*() {
    class Dock extends Node.Service<Dock>()("Dock", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Fleet", FleetGame)
        yield* Node.follow(Hull, HullSight, { in: match })
        return {
          ships: Effect.flatMap(Node.all(HullSight), Effect.forEach(({ name, x }) => Effect.all({ name, x }))),
          parts: Effect.flatMap(Node.all(PartSight), Effect.forEach(({ seen }) => seen))
        }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Dock, h => h.main()))
    // By now one of them is in the fog, and a page that runs the match has it all the same.
    yield* story.tick(5)
    expect(names(yield* story.read(page => page.ships))).toEqual(["Swift", "Slow"])
    expect((yield* story.read(page => page.parts)).map(({ kind }) => kind)).toEqual(["gun", "balloon", "gun", "gun", "balloon", "gun"])
  }).pipe(Effect.scoped))

  it.effect("follows no class that the match does not list", () => Effect.gen(function*() {
    class Gossip extends Node.Service<Gossip>()("Gossip", { make: (_: Node.Observed<typeof Rumour>) => Effect.succeed({}) }) {}
    class Tavern extends Node.Service<Tavern>()("Tavern", {
      make: Effect.gen(function*() {
        const match = yield* Replica.watch("Fleet", FleetView, { game: FleetGame })
        yield* Node.follow(Rumour, Gossip, { in: match as never })
      })
    }) {}
    const opened = yield* Effect.exit(Effect.flatMap(Story.run(Browser.node(Tavern, h => h.main())), story => story.tick()))
    expect(opened._tag === "Failure" && String(opened.cause)).toContain("does not list Rumour, so no node of it can be followed")
  }).pipe(Effect.scoped))
})

it.effect("perViewer asks once for each viewer and tick, however many nodes want to know", () => Effect.gen(function*() {
  const session = yield* Session.run(FleetGame, { people: 2 })
  const all = ["0", "1", null].map(player => Replica.publisher(FleetView, { player, match: "fleet" }))
  for (let i = 0; i < 2; i++) {
    yield* session.tick()
    asked.length = 0
    for (const publisher of all) publisher.snapshot(session.confirmed)
    expect(asked).toEqual(["0", "1", null])
  }
}).pipe(Effect.scoped))

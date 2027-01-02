/** The nodes of a match that a page is only shown, which it follows as it does those of a game. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"

/** What a page can know: a hull, and the guns and the balloons on it. Both of those say what a `PartSync` does. */
class HullSync extends Replica.Sync<HullSync>()("HullSync", { name: Schema.String, x: Schema.Finite }) {}
class PartSync extends Replica.Sync<PartSync>()("PartSync", { kind: Schema.Literals(["gun", "balloon"]), count: Schema.Int }) {}
class RumourSync extends Replica.Sync<RumourSync>()("RumourSync", { text: Schema.String }) {}
const FleetView = Replica.define({ name: "Fleet", version: 1, nodes: [HullSync, PartSync] })

class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.fnUntraced(function*({ rate }: { readonly rate: number }) {
    const shots = yield* Node.state(0)
    yield* Node.process(shots.update(n => n + rate))
    yield* PartSync.add("Sync", { kind: "gun", count: shots.get })
  })
}) {}
class Balloon extends Node.Service<Balloon>()("Balloon", { make: Effect.asVoid(PartSync.add("Sync", { kind: "balloon", count: 9 })) }) {}
/** It has no synchronizer, so what is on it looks as if it were on the ship itself. */
class Deck extends Node.Service<Deck>()("Deck", {
  make: (props: { readonly rate: number }) => Effect.andThen(Gun.add("Gun", props), Balloon.add("Balloon"))
}) {}
/** What is down there is for the crew alone. */
class Hold extends Node.Service<Hold>()("Hold", {
  make: Effect.gen(function*() {
    yield* PartSync.add("Sync", { kind: "balloon", count: 0 }, { visibleTo: ({ player }) => player?.slot === 1 })
    yield* Gun.add("Smuggled", { rate: 0 })
  })
}) {}

const asked: (Player.Id | null)[] = []
/** Ships hide in the fog between 3 and 6. */
const fog = Replica.perViewer(({ player }) => Effect.sync(() => {
  asked.push(player && player.id)
  return (x: number) => x > 3 && x < 6
}))
class Ship extends Node.Service<Ship>()("Ship", {
  make: Effect.fnUntraced(function*({ name, speed }: { readonly name: string; readonly speed: number }) {
    const x = yield* Node.state(0)
    yield* Node.process(x.update(x => x + speed))
    yield* Deck.add("Deck", { rate: speed + 1 })
    yield* Hold.add("Hold")
    yield* HullSync.add("Sync", { name, x: x.get }, {
      visibleTo: Effect.fnUntraced(function*(viewer) {
        const hidden = yield* fog(viewer)
        return !hidden(yield* x.get)
      })
    })
  })
}) {}
class Fleet extends Node.Service<Fleet>()("Fleet", {
  make: Effect.gen(function*() {
    yield* Ship.add("Swift", { name: "Swift", speed: 1 })
    yield* Ship.add("Slow", { name: "Slow", speed: 0 })
  })
}) {}
const FleetGame = Node.simulation(Fleet, { players: 2 })

const made: string[] = []
class PartSight extends Node.Service<PartSight>()("PartSight", {
  make: ({ kind, count }: Node.Observed<typeof PartSync>) => Effect.succeed({ seen: Effect.all({ kind, count }) })
}) {}
class HullSight extends Node.Service<HullSight>()("HullSight", {
  make: Effect.fnUntraced(function*({ name, x }: Node.Observed<typeof HullSync>) {
    made.push(yield* name)
    // It looks below its own hull alone.
    yield* Node.follow(PartSync, PartSight)
    return { name, x }
  })
}) {}
class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.gen(function*() {
    const match = yield* Replica.watch("Fleet", FleetView, { game: FleetGame })
    yield* Node.follow(HullSync, HullSight, { in: match })
    return {
      hulls: match.all(HullSync),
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

  it.effect("is below the nearest one that is shown, and several nodes can be the same to a page", () => Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Harbor, h => h.main()))
    yield* story.tick(2)
    expect(yield* story.read(page => page.parts)).toEqual([
      { kind: "gun", count: 4 }, { kind: "balloon", count: 9 }, { kind: "gun", count: 2 }, { kind: "balloon", count: 9 }
    ])
  }).pipe(Effect.scoped))

  it.effect("hides what is below a node whose first synchronizer is not shown", () => Effect.gen(function*() {
    const session = yield* Session.run(FleetGame, { people: 2 })
    const guns = (player: string | null) => {
      const packet = Replica.publisher(FleetView, { player, match: "fleet" }).snapshot(session.confirmed)!
      return (JSON.parse(packet).add as readonly unknown[][]).filter(([, , , , said]) => (said as { kind?: string }).kind === "gun").length
    }
    expect([guns("0"), guns("1"), guns(null)]).toEqual([2, 4, 2])
  }).pipe(Effect.scoped))

  it.effect("has the same follower as in a match that the page runs, where every node is there", () => Effect.gen(function*() {
    class Dock extends Node.Service<Dock>()("Dock", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Fleet", FleetGame)
        yield* Node.follow(HullSync, HullSight, { in: match })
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
    expect((yield* story.read(page => page.parts)).map(({ kind }) => kind)).toEqual(["gun", "balloon", "balloon", "gun", "gun", "balloon", "balloon", "gun"])
  }).pipe(Effect.scoped))

  it.effect("follows no class that the match does not list", () => Effect.gen(function*() {
    class Gossip extends Node.Service<Gossip>()("Gossip", { make: (_: Node.Observed<typeof RumourSync>) => Effect.succeed({}) }) {}
    class Tavern extends Node.Service<Tavern>()("Tavern", {
      make: Effect.gen(function*() {
        const match = yield* Replica.watch("Fleet", FleetView, { game: FleetGame })
        yield* Node.follow(RumourSync, Gossip, { in: match as never })
      })
    }) {}
    const opened = yield* Effect.exit(Effect.flatMap(Story.run(Browser.node(Tavern, h => h.main())), story => story.tick()))
    expect(opened._tag === "Failure" && String(opened.cause)).toContain("does not list RumourSync, so no node of it can be followed")
  }).pipe(Effect.scoped))
})

class CrewSync extends Replica.Sync<CrewSync>()("CrewSync", { count: Schema.Int }) {}
class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.gen(function*() {
    yield* HullSync.add("Sync", { name: "Boat", x: 0 })
    yield* CrewSync.add("Crew", { count: 3 })
    yield* Gun.add("Gun", { rate: 0 })
  })
}) {}
const BoatGame = Node.simulation(Boat)
const BoatView = Replica.define({ name: "Boat", version: 1, nodes: [HullSync, CrewSync, PartSync] })
/** Each of them says what it found below its own synchronizer. */
class Found extends Node.Service<Found>()("Found", { make: ({ what }: { readonly what: string }) => Effect.succeed({ what }) }) {}
class GunBelow extends Node.Service<GunBelow>()("GunBelow", {
  make: (_: Node.Observed<typeof PartSync>) => Effect.asVoid(Found.add("Found", { what: "gun" }))
}) {}
class HullBelow extends Node.Service<HullBelow>()("HullBelow", {
  make: (_: Node.Observed<typeof HullSync>) => Effect.asVoid(Found.add("Found", { what: "hull" }))
}) {}
class Crew extends Node.Service<Crew>()("Crew", {
  make: (_: Node.Observed<typeof CrewSync>) => Effect.gen(function*() {
    yield* Found.add("Found", { what: "crew" })
    yield* Node.follow(PartSync, GunBelow)
    yield* Node.follow(HullSync, HullBelow)
  })
}) {}
class Whole extends Node.Service<Whole>()("Whole", {
  make: (_: Node.Observed<typeof HullSync>) => Effect.gen(function*() {
    yield* Node.follow(HullSync, HullBelow)
    yield* Node.follow(CrewSync, Crew)
    yield* Node.follow(PartSync, GunBelow)
  })
}) {}
for (const runs of [true, false]) {
  it.effect(`the first synchronizer has the rest of its node below it, and no other has any, when the page ${runs ? "runs the match" : "is shown it"}`, () =>
    Effect.gen(function*() {
      class Pier extends Node.Service<Pier>()("Pier", {
        make: Effect.gen(function*() {
          const match = runs ? yield* Session.add("Boat", BoatGame) : yield* Replica.watch("Boat", BoatView, { game: BoatGame })
          yield* Node.follow(HullSync, Whole, { in: match })
          return { found: Effect.map(Node.all(Found), all => all.map(({ what }) => what)) }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Pier, h => h.main()))
      yield* story.tick(3)
      expect(yield* story.read(page => page.found)).toEqual(["crew", "gun"])
    }).pipe(Effect.scoped))
}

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

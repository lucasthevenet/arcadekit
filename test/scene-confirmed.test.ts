/**
 * A session that predicts has two states: what the player sees and what nothing takes back. Which scene reads which,
 * and which of the two starts and stops the local scenes of the page.
 */
import { Context, Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { shell } from "../packages/arcadekit/src/internal/kernel/local.js"
import type { AnyScreen } from "../packages/arcadekit/src/internal/kernel/screen.js"
import { changes, inRoom, pressing, type Room } from "./scene-room.ts"

class Taken extends Message.make("Taken", { by: Schema.String }) {}

const Pad = Input.actions("Arena", { Grab: Input.button([Input.key("KeyE")]), Bow: Input.button([Input.key("KeyB")]) })
const owner = Schema.NullOr(Schema.String)

/** One coin, which belongs to the first member who grabs it. Its owner then stands on a podium. */
const Coin = Scene.simulation({ name: "Coin", model: Schema.Struct({ worth: Schema.Int }), shares: ({ model }) => model })
const Podium = Scene.simulation({
  name: "Podium", key: Schema.String, input: { Bow: Pad.Bow }, model: Schema.Struct({ bows: Schema.Int })
})
const PodiumLogic = Podium.logic({ init: () => ({ bows: 0 }), on: { Bow: $ => $.evolve({ bows: n => n + 1 }) } })
const Arena = Scene.simulation({
  name: "Arena", input: { Grab: Pad.Grab }, emits: [Taken], model: Schema.Struct({ owner }), shares: ({ model }) => model
})
const ArenaLogic = Arena.logic({
  init: () => ({ owner: null }),
  children: ({ model }) => ({
    floor: model.owner === null && Scene.child(Coin.logic({ init: () => ({ worth: 5 }) })),
    podium: model.owner !== null && Scene.child(PodiumLogic, { key: model.owner })
  }),
  on: { Grab: $ => $.model.owner === null ? $.evolve({ owner: $.player }).emit(new Taken({ by: $.player })) : $ }
})
const arena = Session.online(ArenaLogic, { room: "room", seats: 2 })

/** A local scene that keeps every owner it read, predicted and heard. */
const Lobby = Scene.local({
  name: "Lobby",
  model: Schema.Struct({ read: Schema.Array(owner), predicted: Schema.Array(owner), heard: Schema.Array(Schema.String) })
})
const LobbyLogic = Lobby.logic({
  uses: [Scene.optional(Arena)],
  init: () => ({ read: [], predicted: [], heard: [] }),
  children: () => ({ arena }),
  on: { Arena: { Taken: ($, { by }) => $.evolve({ heard: list => [...list, by] }) } },
  step: $ => $.evolve({
    read: list => [...list, $.get(Arena)?.owner ?? null],
    predicted: list => [...list, $.predicted.get(Arena)?.owner ?? null]
  })
})
const ArenaView = Browser.scene(ArenaLogic).make({ view: h => h.p.children("arena") })
const LobbyView = Browser.scene(LobbyLogic).make({ view: h => h.div(h.children.arena(ArenaView)) })

/**
 * Both members grab the coin. The rival was first and the page has not heard of it, so the page predicts that the coin
 * is its own until the room answers. `each` runs after every tick of the page.
 */
const race = ({ story, beat, host }: Room, each: Effect.Effect<void> = Effect.void) => Effect.gen(function*() {
  yield* story.hold(0, Pad.Grab, true)
  for (let i = 0; i < 15; i++) {
    yield* story.tick()
    yield* each
    yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
  }
  expect(host.session.model(Arena)?.owner).toBe("1")
})

/** A local scene that starts one Effect in its life, and writes down for whom. */
const starting = () => {
  const started: string[] = []
  const Fanfare = Scene.local({ name: "Fanfare", key: Schema.String, model: Schema.Struct({ done: Schema.Boolean }) })
  const FanfareLogic = Fanfare.logic({
    init: () => ({ done: false }),
    step: $ => $.model.done ? $ : $.set({ done: true }).run(Effect.sync(() => void started.push($.key)))
  })
  return { started, Fanfare: Browser.scene(FanfareLogic).make({ view: h => h.p.children(h.key) }) }
}

describe("reading a session that predicts", () => {
  it("draws a scene of the session as it is predicted, with what is confirmed beside it", () =>
    inRoom(arena, Story.run(LobbyView, { actions: [Pad] }), room => Effect.gen(function*() {
      const drawn: string[] = []
      yield* race(room, Effect.gen(function*() {
        const { model, confirmed } = (yield* room.story.view(Arena))!
        const agreed = (confirmed!.model as { readonly owner: string | null }).owner
        drawn.push(`${(model as { readonly owner: string | null }).owner}/${agreed}`)
        // The scene is gone from the prediction and still there in the other state, which never contradicts itself.
        expect(confirmed!.get("Coin")).toEqual(agreed === null ? { worth: 5 } : undefined)
      }))
      expect(changes(drawn)).toEqual(["0/null", "1/1"])
    })))

  it("shows a local scene what is confirmed, and what is predicted when it asks for that", () =>
    inRoom(arena, Story.run(LobbyView, { actions: [Pad] }), room => Effect.gen(function*() {
      const read: unknown[] = [], predicted: unknown[] = []
      yield* race(room, Effect.gen(function*() {
        const lobby = (yield* room.story.view(Lobby))!
        read.push((lobby.get("Arena") as { readonly owner: string | null }).owner)
        predicted.push((lobby.predicted!.get("Arena") as { readonly owner: string | null }).owner)
      }))
      // What its view draws, what its logic read, and what it heard.
      expect(changes(read)).toEqual([null, "1"])
      expect(changes(predicted)).toEqual(["0", "1"])
      const model = (yield* room.story.model(Lobby))!
      expect(changes(model.read)).toEqual([null, "1"])
      expect(changes(model.predicted)).toEqual([null, "0", "1"])
      expect(model.heard).toEqual(["1"])
    })))

  it("saves and records what is confirmed", () =>
    inRoom(arena, Story.run(LobbyView, { actions: [Pad] }), room => Effect.gen(function*() {
      const saved: (string | undefined)[] = []
      yield* race(room, Effect.gen(function*() { saved.push(yield* room.story.checkpoint(Arena)) }))
      const reopened = yield* Story.simulate(ArenaLogic)
      const owners = saved.map(checkpoint => {
        reopened.restore(checkpoint!)
        return reopened.model(Arena)!.owner
      })
      expect(changes(owners)).toEqual([null, "1"])
      const replayed = yield* Replay.run(ArenaLogic, (yield* room.story.recording(Arena))!)
      expect(replayed.model(Arena)).toEqual({ owner: "1" })
    })))

  it("reads both states at any depth of the session", () => {
    const Count = Schema.Struct({ n: Schema.Int })
    const Leaf = Scene.simulation({ name: "Leaf", model: Count })
    const Mid = Scene.simulation({ name: "Mid" })
    const Root = Scene.simulation({ name: "Root", model: Count, shares: ({ model }) => model })
    const RootLogic = Root.logic({
      init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }),
      children: () => ({ mid: Scene.child(Mid.logic({ children: () => ({ leaf: Scene.child(LeafLogic) }) })) })
    })
    const LeafLogic = Leaf.logic({ init: () => ({ n: 0 }), step: $ => $.evolve({ n: n => n + 1 }) })
    const Page = Scene.local({ name: "Page" })
    const match = Session.online(RootLogic, { room: "room", seats: 2 })
    const View = Browser.scene(Page.logic({ children: () => ({ match }) })).make({ view: h => h.div.children("page") })
    return inRoom(match, Story.run(View), ({ story }) => Effect.gen(function*() {
      const { tick, model, confirmed, get } = (yield* story.view(Leaf))!
      const agreed = confirmed!.model as { readonly n: number }
      expect(model).toEqual({ n: tick })
      expect(agreed.n).toBeLessThan(tick)
      expect(get("Root")).toEqual(model)
      expect(confirmed!.get("Root")).toEqual(agreed)
    }))
  })

  it("never shows a scene itself among the others, in either state", () => {
    const Boat = Scene.simulation({ name: "Boat", key: Player.Id, shares: () => 0 })
    const Fleet = Scene.simulation({ name: "Fleet" })
    const FleetLogic = Fleet.logic({
      children: ({ players }) => ({ boats: players.map(key => Scene.child(Boat.logic({ uses: [Boat] }), { key })) })
    })
    const Page = Scene.local({ name: "Page" })
    const match = Session.online(FleetLogic, { room: "room", seats: 2 })
    const View = Browser.scene(Page.logic({ children: () => ({ match }) })).make({ view: h => h.div.children("page") })
    return inRoom(match, Story.run(View), ({ story }) => Effect.gen(function*() {
      const { all, confirmed } = (yield* story.view(Boat, Player.Id.make("0")))!
      expect([...all("Boat").keys()]).toEqual(["1"])
      expect([...confirmed!.all("Boat").keys()]).toEqual(["1"])
    }))
  })

  it("has one state in a session of this machine alone", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Page = Scene.local({ name: "Page" })
      const PageLogic = Page.logic({ uses: [Scene.optional(Arena)], children: () => ({ arena: Session.local(ArenaLogic) }) })
      const story = yield* Story.run(Browser.scene(PageLogic).make({ view: h => h.div.children("page") }), { actions: [Pad] })
      yield* story.press(0, Pad.Grab)
      const { model, confirmed } = (yield* story.view(Arena))!
      expect(model).toEqual({ owner: "0" })
      expect(confirmed!.model).toBe(model)
      const page = (yield* story.view(Page))!
      expect(page.get("Arena")).toBe(model)
      expect(page.predicted!.get("Arena")).toBe(model)
    }))))

  it("reads an earlier tick as it was recorded, in both states", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Clock = Scene.simulation({ name: "Clock", model: Schema.Struct({ at: Schema.Int }), shares: ({ model }) => model })
      const ClockLogic = Clock.logic({ init: () => ({ at: 0 }), step: $ => $.evolve({ at: n => n + 1 }) })
      const Page = Scene.local({ name: "Page" })
      const View = Browser.scene(Page.logic({ children: () => ({ clock: Session.local(ClockLogic) }) })).make({
        view: h => h.div.children("page")
      })
      const tree = shell(View as unknown as AnyScreen, Context.empty())
      for (let i = 0; i < 4; i++) yield* tree.tick({ "0": Input.neutral })
      const then = new Map([["", tree.state], ...[...tree.sessions].map(([path, { state }]) => [path, state] as const)])
      for (let i = 0; i < 6; i++) yield* tree.tick({ "0": Input.neutral })
      const read = (all: ReturnType<typeof tree.snapshots>) => {
        const page = all.get("Page")!, clock = all.get("Page/Clock")!
        return [page.get("Clock"), page.predicted!.get("Clock"), clock.model, clock.confirmed!.model]
      }
      const at = (n: number) => Array.from({ length: 4 }, () => ({ at: n }))
      expect(read(tree.snapshots())).toEqual(at(10))
      expect(read(tree.snapshots(then))).toEqual(at(4))
    }))))
})

describe("local scenes around a session that predicts", () => {
  it.each(["inside the session", "around the session"])("starts a scene that a view %s places only for the confirmed owner", place => {
    const { started, Fanfare } = starting()
    const Inside = Browser.scene(ArenaLogic).make({
      view: (h, { owner }) => h.div(place === "inside the session" && owner !== null && h.place(Fanfare, { key: owner }))
    })
    const View = Browser.scene(LobbyLogic).make({
      view: h => {
        const owner = h.get(Arena)?.owner ?? null
        return h.div(
          h.children.arena(Inside), place === "around the session" && owner !== null && h.place(Fanfare, { key: owner })
        )
      }
    })
    return inRoom(arena, Story.run(View, { actions: [Pad] }), room => Effect.gen(function*() {
      yield* race(room)
      expect(started).toEqual(["1"])
    }))
  })

  it("starts nothing for a scene that only the prediction had", () => {
    const { started, Fanfare } = starting()
    const PodiumView = Browser.scene(PodiumLogic).make({ view: h => h.div(h.place(Fanfare, { key: h.key })) })
    const Board = Browser.scene(ArenaLogic).make({ view: h => h.div(h.children.podium(PodiumView)) })
    const View = Browser.scene(LobbyLogic).make({ view: h => h.div(h.children.arena(Board)) })
    return inRoom(arena, Story.run(View, { actions: [Pad] }), room => Effect.gen(function*() {
      const stood: string[] = []
      yield* race(room, Effect.gen(function*() {
        for (const key of ["0", "1"]) if (yield* room.story.view(Podium, key)) stood.push(key)
      }))
      expect(changes(stood)).toEqual(["0", "1"])
      expect(started).toEqual(["1"])
    }))
  })

  it("keeps a scene running below one that only the prediction removed", () => {
    // The rival nails the crate down before this page breaks it, so the crate was never gone.
    const Crate = Scene.simulation({ name: "Crate" })
    const CrateLogic = Crate.logic({})
    const Yard = Scene.simulation({ name: "Yard", input: { Grab: Pad.Grab }, model: Schema.Struct({ crate: Schema.String }) })
    const YardLogic = Yard.logic({
      init: () => ({ crate: "whole" }),
      children: ({ model }) => ({ crate: model.crate !== "broken" && Scene.child(CrateLogic) }),
      on: { Grab: $ => $.model.crate === "whole" ? $.set({ crate: $.player === "1" ? "nailed" : "broken" }) : $ }
    })
    const { started, Fanfare } = starting()
    const CrateView = Browser.scene(CrateLogic).make({ view: h => h.div(h.place(Fanfare, { key: "creak" })) })
    const YardView = Browser.scene(YardLogic).make({ view: h => h.div(h.children.crate(CrateView)) })
    const Page = Scene.local({ name: "Page" })
    const match = Session.online(YardLogic, { room: "room", seats: 2 })
    const View = Browser.scene(Page.logic({ children: () => ({ match }) })).make({ view: h => h.div(h.children.match(YardView)) })
    return inRoom(match, Story.run(View, { actions: [Pad] }), ({ story, beat }) => Effect.gen(function*() {
      const crates: unknown[] = []
      yield* story.hold(0, Pad.Grab, true)
      for (let i = 0; i < 15; i++) {
        yield* story.tick()
        crates.push((yield* story.model(Yard))!.crate)
        yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
      }
      expect(changes(crates)).toEqual(["broken", "nailed"])
      expect(started).toEqual(["creak"])
    }))
  })

  it("leaves the room on the result the room agreed on", () => {
    // The page shows the result on its own once it reads one, which ends the session.
    const Result = Scene.local({ name: "Result", model: Schema.Struct({ winner: owner }) })
    const ResultLogic = Result.logic({
      uses: [Scene.optional(Arena)],
      init: () => ({ winner: null }),
      children: ({ model }) => ({ arena: model.winner === null && arena }),
      step: $ => $.evolve({ winner: winner => winner ?? $.get(Arena)?.owner ?? null })
    })
    const View = Browser.scene(ResultLogic).make({ view: h => h.div(h.children.arena(ArenaView)) })
    return inRoom(arena, Story.run(View, { actions: [Pad] }), room => Effect.gen(function*() {
      yield* race(room)
      expect(yield* room.story.model(Result)).toEqual({ winner: "1" })
      expect(room.links()).toEqual({ joined: 1, left: 1 })
    }))
  })
})

class Nudge extends Message.make("Nudge") {}

const Way = Input.actions("Street", {
  Walk: Input.axis([Input.keys("KeyA", "KeyD")]),
  Leave: Input.button([Input.key("KeyX")]),
  Ring: Input.button(),
  Deal: Input.button([Input.key("Enter")]),
  Jump: Input.button([Input.key("Enter")])
})

/** A street with a stall that is open until its customer leaves, unless the rival has locked the door before that. */
const Street = Scene.simulation({
  name: "Street", input: { Walk: Way.Walk, Leave: Way.Leave },
  model: Schema.Struct({ door: Schema.String, walked: Schema.Int }), shares: ({ model }) => model.door
})
const Stall = Scene.simulation({ name: "Stall" })
const StallLogic = Stall.logic({})
const StreetLogic = Street.logic({
  init: () => ({ door: "open", walked: 0 }),
  children: ({ model }) => ({ stall: model.door !== "left" && Scene.child(StallLogic) }),
  on: { Leave: $ => $.model.door === "open" ? $.evolve({ door: $.player === "1" ? "locked" : "left" }) : $ },
  step: $ => $.evolve({ walked: n => n + $.input.Walk })
})
const street = Session.online(StreetLogic, { room: "room", seats: 2 })

/** The panel of the stall. It keeps the customer from walking for as long as the player sees it. A clerk stands in it. */
const Haggle = Scene.simulation({ name: "Haggle", input: { Walk: Way.Walk }, model: Schema.Struct({ walked: Schema.Int }) })
const HaggleLogic = Haggle.logic({ init: () => ({ walked: 0 }), step: $ => $.evolve({ walked: n => n + $.input.Walk }) })
const Clerk = Scene.local({ name: "Clerk", input: { Deal: Way.Deal } })
const ClerkView = Browser.scene(Clerk.logic({ on: { Deal: $ => $ } })).make({ view: h => h.p.children("What do you need?") })
const Panel = Scene.local({
  name: "Panel", captures: [Way.Walk], input: { Deal: Way.Deal }, accepts: [Nudge],
  model: Schema.Struct({ steps: Schema.Int, nudges: Schema.Int, deals: Schema.Int, door: Schema.String })
})
const PanelLogic = Panel.logic({
  uses: [Scene.optional(Street)],
  init: () => ({ steps: 0, nudges: 0, deals: 0, door: "open" }),
  children: () => ({ haggle: Session.local(HaggleLogic) }),
  on: { Nudge: $ => $.evolve({ nudges: n => n + 1 }), Deal: $ => $.evolve({ deals: n => n + 1 }) },
  step: $ => $.evolve({ steps: n => n + 1, door: $.predicted.get(Street) ?? "nowhere" })
})
const HaggleView = Browser.scene(HaggleLogic).make({ view: h => h.div(h.place(ClerkView)) })
const PanelView = Browser.scene(PanelLogic).make({ view: h => h.div(h.children.haggle(HaggleView)) })

/** The street as each of two views draws it: with the panel on the model of the street, or on the stall in it. */
const streets = {
  "its view no longer places": Browser.scene(StreetLogic).make({
    view: (h, { door }) => h.div(door !== "left" && h.place(PanelView))
  }),
  "whose scene is gone": Browser.scene(StreetLogic).make({
    view: h => h.div(h.children.stall(Browser.scene(StallLogic).make({ view: h => h.div(h.place(PanelView)) })))
  })
}
const Town = Scene.local({ name: "Town" })
const TownLogic = Town.logic({ children: () => ({ street }) })
const townOf = (view: typeof streets[keyof typeof streets]) =>
  Browser.scene(TownLogic).make({ view: h => h.div(h.children.street(view)) })

describe("a panel the prediction has already closed", () => {
  const seen = ({ story }: Room) => Effect.map(story.view(Street), at => {
    const { tick, model, confirmed } = at!
    const { door, walked } = model as { readonly door: string; readonly walked: number }
    return { tick, door, walked, confirmed: (confirmed!.model as { readonly door: string }).door }
  })

  it.each(Object.entries(streets))("holds nothing back and lives on until that is confirmed: one %s", (_, view) =>
    inRoom(street, Story.run(townOf(view), { actions: [Way] }), room => Effect.gen(function*() {
      const { story, play } = room
      yield* story.hold(0, Way.Walk, 1)
      yield* play(2)
      expect(yield* seen(room)).toMatchObject({ door: "open", walked: 0 })
      expect((yield* story.model(Haggle))!.walked).toBe(2)

      // The customer leaves, and the room has not heard of it. The next tick walks, although the panel is still there.
      yield* story.click(Street, Way.Leave)
      yield* play(1)
      const left = yield* seen(room), before = (yield* story.model(Panel))!
      expect(left).toMatchObject({ door: "left", confirmed: "open", walked: 0 })
      yield* story.send(Panel, new Nudge())
      yield* play(3)
      const now = yield* seen(room)
      expect(now).toMatchObject({ door: "left", confirmed: "open", walked: now.tick - left.tick })
      expect(now.walked).toBeGreaterThan(1)
      expect(yield* story.model(Panel)).toEqual({ ...before, steps: before.steps + 3, nudges: 1, door: "left" })
      // The stick has moved on to the street, so the game inside the panel no longer has it.
      expect((yield* story.model(Haggle))!.walked).toBe(3)

      yield* play(10)
      expect(yield* seen(room)).toMatchObject({ confirmed: "left" })
      expect(yield* story.model(Panel)).toBeUndefined()
    })))

  it.each(Object.entries(streets))("is back in the same life when the prediction was wrong: one %s", (_, view) =>
    inRoom(street, Story.run(townOf(view), { actions: [Way] }), room => Effect.gen(function*() {
      const { story, beat } = room
      const doors: string[] = []
      const mounted = (yield* story.view(Panel))!.mounted
      yield* story.hold(0, Way.Walk, 1)
      yield* story.click(Street, Way.Leave)
      for (let i = 0; i < 15; i++) {
        yield* story.tick()
        doors.push((yield* seen(room)).door)
        yield* beat(1, i === 0 ? pressing(Way.Leave) : Input.neutral)
      }
      expect(changes(doors)).toEqual(["left", "locked"])
      expect((yield* story.view(Panel))!.mounted).toBe(mounted)
      // What was walked while the page thought the door was open stands. Since then the panel holds the stick again.
      const { walked } = yield* seen(room)
      yield* room.play(2)
      expect((yield* seen(room)).walked).toBe(walked)
    })))

  it("holds the stick again from the tick after a scene of the page opened it", () => {
    const Bell = Scene.local({
      name: "Bell", input: { Ring: Way.Ring }, model: Schema.Struct({ rung: Schema.Boolean }), shares: ({ model }) => model
    })
    const BellLogic = Bell.logic({ init: () => ({ rung: false }), on: { Ring: $ => $.set({ rung: true }) } })
    const Ringing = Browser.scene(StreetLogic).make({
      uses: [Bell], view: h => h.div(h.get(Bell)?.rung && h.place(PanelView))
    })
    const View = Browser.scene(Town.logic({ children: () => ({ street, bell: Scene.child(BellLogic) }) })).make({
      view: h => h.div(h.children.street(Ringing))
    })
    return inRoom(street, Story.run(View, { actions: [Way] }), room => Effect.gen(function*() {
      const { story, play } = room
      yield* story.hold(0, Way.Walk, 1)
      yield* play(3)
      yield* story.click(Bell, Way.Ring)
      yield* play(1)
      const { walked } = yield* seen(room)
      expect(walked).toBeGreaterThan(0)
      yield* play(4)
      expect(yield* seen(room)).toMatchObject({ walked })
    }))
  })

  it("leaves a key it shares with the page to the page", () => {
    // Both answer to Enter. The town takes the deal for the panel, so while the panel is open nobody jumps.
    const Square = Scene.local({ name: "Square", captures: [Way.Deal] })
    const SquareLogic = Square.logic({ children: () => ({ street }) })
    const Jumper = Scene.local({ name: "Jumper", input: { Jump: Way.Jump }, model: Schema.Struct({ jumps: Schema.Int }) })
    const JumperLogic = Jumper.logic({ init: () => ({ jumps: 0 }), on: { Jump: $ => $.evolve({ jumps: n => n + 1 }) } })
    const Place = Scene.local({ name: "Place" })
    const PlaceLogic = Place.logic({ children: () => ({ square: Scene.child(SquareLogic), jumper: Scene.child(JumperLogic) }) })
    const SquareView = Browser.scene(SquareLogic).make({
      view: h => h.div(h.children.street(streets["its view no longer places"]))
    })
    const View = Browser.scene(PlaceLogic).make({ view: h => h.div(h.children.square(SquareView)) })
    return inRoom(street, Story.run(View, { actions: [Way] }), ({ story, play }) => Effect.gen(function*() {
      const enter = Effect.gen(function*() {
        yield* story.tap(0, Input.key("Enter"))
        return [(yield* story.model(Panel))!.deals, (yield* story.model(Jumper))!.jumps]
      })
      expect(yield* enter).toEqual([1, 0])
      yield* story.click(Street, Way.Leave)
      yield* play(1)
      expect(yield* enter).toEqual([1, 1])
    }))
  })

  it("leaves the views around it alive", () => {
    // The door shuts by itself, because a scene that captures everything lets no click through to the street.
    const Fair = Scene.simulation({
      name: "Fair", input: { Leave: Way.Leave }, model: Schema.Struct({ ticks: Schema.Int, claps: Schema.Int })
    })
    const FairLogic = Fair.logic({
      init: () => ({ ticks: 0, claps: 0 }),
      on: { Leave: $ => $.evolve({ claps: n => n + 1 }) },
      step: $ => $.evolve({ ticks: n => n + 1 })
    })
    const Show = Scene.local({ name: "Show", captures: "all" })
    const ShowView = Browser.scene(Show.logic({})).make({ view: h => h.p.children("Ladies and gentlemen") })
    const match = Session.online(FairLogic, { room: "room", seats: 2 })
    const View = Browser.scene(Town.logic({ children: () => ({ match }) })).make({
      view: h => h.div(h.children.match(Browser.scene(FairLogic).make({
        view: (h, { ticks }) => h.div(ticks < 50 && h.place(ShowView))
      })))
    })
    return inRoom(match, Story.run(View, { actions: [Way] }), ({ story, play }) => Effect.gen(function*() {
      const clap = Effect.gen(function*() {
        yield* story.click(Fair, Way.Leave)
        yield* play(1)
        return [(yield* story.view(Fair))!.inert, (yield* story.model(Fair))!.claps]
      })
      expect(yield* clap).toEqual([true, 0])
      while ((yield* story.model(Fair))!.ticks < 50) yield* play(1)
      expect((yield* story.view(Fair))!.confirmed!.model).toMatchObject({ claps: 0 })
      expect(yield* story.view(Show)).toBeDefined()
      expect(yield* clap).toEqual([false, 1])
    }))
  })
})

describe("a scene that only the prediction has", () => {
  it("takes a click and a choice", () => {
    const Say = Input.actions("Say", { Say: Input.choice({ text: Schema.String }), Bow: Input.button() })
    const Speaker = Scene.simulation({
      name: "Speaker", input: Say, model: Schema.Struct({ said: Schema.Array(Schema.String), bows: Schema.Int })
    })
    const SpeakerLogic = Speaker.logic({
      init: () => ({ said: [], bows: 0 }),
      on: {
        Say: ($, { text }) => $.evolve({ said: said => [...said, text] }), Bow: $ => $.evolve({ bows: n => n + 1 })
      }
    })
    const Hall = Scene.simulation({ name: "Hall", input: { Grab: Pad.Grab }, model: Schema.Struct({ open: Schema.Boolean }) })
    const HallLogic = Hall.logic({
      init: () => ({ open: false }),
      children: ({ model }) => ({ speaker: model.open && Scene.child(SpeakerLogic) }),
      on: { Grab: $ => $.set({ open: true }) }
    })
    const match = Session.online(HallLogic, { room: "room", seats: 2 })
    const View = Browser.scene(Town.logic({ children: () => ({ match }) })).make({ view: h => h.div.children("town") })
    return inRoom(match, Story.run(View, { actions: [Pad, Say] }), ({ story, host, play }) => Effect.gen(function*() {
      yield* story.click(Hall, Pad.Grab)
      yield* play(1)
      expect((yield* story.view(Speaker))!.confirmed!.model).toBeUndefined()
      yield* story.click(Speaker, Say.Bow)
      yield* story.click(Speaker, Say.Say({ text: "Friends" }))
      yield* play(1)
      expect(yield* story.model(Speaker)).toEqual({ said: ["Friends"], bows: 1 })
      yield* play(10)
      expect(host.session.model(Speaker)).toEqual({ said: ["Friends"], bows: 1 })
    }))
  })
})

/** Branches of a page that belong to a seat: whose keys a node hears, whom the seat plays, and which bindings are its own. */
import { Effect, Layer, Option } from "effect"
import { assert, describe, it } from "@effect/vitest"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { many, openHost } from "./hosting.ts"

const Pad = Input.actions("Pad", {
  Steer: Input.axis({ steps: 4 }), Boost: Input.button(),
  Crash: Input.button(), Again: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Steer: [Input.keys("KeyA", "KeyD")],
  Boost: [Input.key("Space")],
  Crash: [Input.key("KeyC")],
  Again: [Input.key("KeyR")]
})
const Ui = Input.actions("Ui", {
  Up: Input.button(),
  Menu: Input.button(), Back: Input.button()
})
const UiKeys = Input.bind(Ui, { Up: [Input.key("ArrowUp")], Menu: [Input.key("Escape")], Back: [Input.key("Backspace")] })
const UiKeys2 = Input.bind(Ui, { Up: [Input.key("KeyI")], Menu: [Input.key("Escape")], Back: [Input.key("Backspace")] })
/** What a player may choose. */
const Lefty = Input.bind(Ui, { Up: [Input.key("KeyU")], Menu: [Input.key("Escape")], Back: [Input.key("Backspace")] })
const one = Seat.Id.make(1), two = Seat.Id.make(2)

/** Whoever is there says something on every tick, in the order of the tree. */
let said: unknown[] = []
const say = <A, R>(what: Effect.Effect<A, never, R>) => Node.process(Effect.map(what, it => void said.push(it)))
const heard = (story: Story.Local<unknown>, ticks = 1) => Effect.gen(function*() {
  if (ticks > 1) yield* story.tick(ticks - 1)
  said = []
  yield* story.tick()
  return said
})
const page = <Self extends Node.Class<any, any, any, any, any, any>>(type: Self) => Browser.node(type, h => h.p("page"))

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, x = yield* Node.state(0), boosts = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Pad.Boost), () => boosts.update(n => n + 1))
    yield* Node.connect(Input.pressed(Pad.Crash), () => Node.free)
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
    return { slot, x: x.get, boosts: boosts.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", Car)
    yield* Node.connect(Player.anyone.pressed(Pad.Again), ({ by }) => cars.renew(by))
  })
}) {}
const Race = Node.simulation(Track, { input: [Pad], players: 4 })

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*(car: Node.Observed<typeof Car>) {
    const { id: seat } = yield* Seat.Me, { id: player, slot } = yield* Player.Me, ups = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Ui.Up), () => ups.update(n => n + 1))
    yield* Node.connect(Input.pressed(Ui.Menu), () => Input.press(Pad.Boost))
    yield* say(Effect.map(Effect.all([ups.get, car.boosts]), ([ups, boosts]) => ({ seat, player, slot, car: car.slot, ups, boosts })))
  })
}) {}
class Badge extends Node.Service<Badge>()("Badge", {
  make: Effect.fnUntraced(function*({ from }: { readonly from: number }) {
    const { id: seat } = yield* Seat.Me, { id, slot } = yield* Player.Me
    yield* say(Effect.succeed(`${from}: ${seat} plays ${id} in ${slot}`))
  })
}) {}

/** The first seats of the machine, this many. */
const first = (count: number) => Array.from({ length: count }, (_, i) => Seat.Id.make(i))

describe("a branch for each seat", () => {
  class Panel extends Node.Service<Panel>()("Panel", {
    make: Effect.gen(function*() {
      const { id } = yield* Seat.Me, ups = yield* Node.state(0)
      yield* Node.connect(Input.pressed(Ui.Up), () => ups.update(n => n + 1))
      yield* Node.connect(Input.pressed(Ui.Menu), () => Input.press(Ui.Up))
      yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
      yield* say(Effect.map(Effect.all([ups.get, Input.read(Pad)]), ([ups, { Steer }]) => ({ id, ups, Steer })))
      return { id, press: Input.press(Ui.Up) }
    })
  }) {}
  class Panels extends Node.Service<Panels>()("Panels", {
    make: Effect.gen(function*() {
      const presses = yield* Node.state<readonly unknown[]>([]), wired = yield* Node.state<readonly unknown[]>([])
      const add = (press: unknown) => presses.update(all => [...all, press])
      // The branch is told about before the node that adds it is ready, so it connects and changes nothing yet.
      const panels = yield* Seat.each("Panels", Panel, { wire: (panel, seat) => wired.update(all => [...all, [panel.id, seat]]) })
      yield* Node.connect(Seat.anyone.pressed(Ui.Up), ({ by }) => add(by))
      yield* Node.connect(Seat.of(one).pressed(Ui.Up), () => add("one"))
      yield* Node.connect(Seat.of(one).pressed(Ui.Menu), () => add("menu of one"))
      const strongest = yield* Node.state<readonly number[]>([])
      yield* Node.process(Effect.gen(function*() {
        const mine = yield* Seat.of(one).read(Pad), most = yield* Seat.anyone.read(Pad)
        yield* strongest.set([mine.Steer, most.Steer])
      }))
      return { presses: presses.get, wired: wired.get, strongest: strongest.get, seats: Seat.all, panels: panels.all, of: panels.of, boost: Seat.of(one).press(Ui.Up) }
    })
  }) {}
  const open = Story.run(page(Panels)).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, UiKeys] }, { controls: [PadKeys, UiKeys2] }])))

  it.effect("hears the keys of its own seat, and the node above can tell them apart", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.deepEqual(yield* story.read(panels => panels.seats), [Seat.first, one])
    assert.deepEqual(yield* story.read(panels => panels.wired), [[0, 0], [1, 1]])
    yield* story.press(1, Ui.Up)
    yield* story.hold(0, Pad.Steer, -1)
    yield* story.hold(1, Pad.Steer, 0.5)
    assert.deepEqual(yield* heard(story), [{ id: 0, ups: 0, Steer: -1 }, { id: 1, ups: 1, Steer: 0.5 }])
    assert.deepEqual(yield* story.read(panels => panels.strongest), [0.5, -1])
    assert.deepEqual((yield* story.read(panels => panels.presses)).toSorted(), [1, "one"])
  }))

  it.effect("presses buttons for its own seat, from a handler, from a click and by name", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.press(1, Ui.Menu)
    assert.deepEqual((yield* heard(story)).map(it => (it as { ups: number }).ups), [0, 1])
    yield* story.click(Panel, panel => panel.press)
    assert.deepEqual((yield* heard(story, 2)).map(it => (it as { ups: number }).ups), [1, 1])
    yield* story.click(Panels, panels => panels.boost)
    assert.deepEqual((yield* heard(story, 2)).map(it => (it as { ups: number }).ups), [1, 2])
  }))

  it.effect("stays away when it frees itself, and a click in another one is of its own seat", Effect.fnUntraced(function*() {
    const story = yield* open
    const panels = story.read(panels => Effect.map(panels.panels, all => all.map(({ id }) => id)))
    assert.deepEqual(yield* panels, [0, 1])
    yield* story.press(0, Ui.Back)
    assert.deepEqual(yield* heard(story, 5), [{ id: 1, ups: 0, Steer: 0 }])
    assert.deepEqual(yield* panels, [1])
    assert.deepEqual(yield* story.read(panels => Effect.map(panels.of(Seat.first), Option.isNone)), true)
    // The first panel is the one of seat 1 now. A view raises a button there, or an Effect of the node.
    yield* story.click(Panel, () => Ui.Up)
    assert.deepEqual(yield* heard(story, 2), [{ id: 1, ups: 1, Steer: 0 }])
    yield* story.click(Panel, panel => panel.press)
    assert.deepEqual(yield* heard(story, 2), [{ id: 1, ups: 2, Steer: 0 }])
  }))

  it.effect("cannot name a seat that the machine does not have", Effect.fnUntraced(function*() {
    const story = yield* Story.run(page(Panels))
      .pipe(Effect.provide(Input.layer(PadKeys, UiKeys)), Effect.catchDefect(cause => Effect.succeed(String(cause))))
    // The page names a second seat, which is a mistake that says what to do.
    assert.match(String(story), /There is no seat 1 at this machine, which has 1/)
  }))
})

describe("a branch for each seat that plays", () => {
  class Couch extends Node.Service<Couch>()("Couch", {
    make: Effect.gen(function*() {
      const playing = yield* Node.state(2)
      const match = yield* Session.add("Race", Race, { playing: Effect.map(playing.get, first) })
      yield* Seat.follow(Car, Hud, { in: match })
      yield* Seat.each("Badges", Badge, { in: match, props: seat => ({ from: seat * 10 }) })
      return { mine: match.mine, playing }
    })
  }) {}
  const open = Story.run(page(Couch)).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, UiKeys] }, { controls: [PadKeys, UiKeys2] }, { controls: [PadKeys, UiKeys] }])))

  it.effect("follows the car of its player and hears the keys of its seat", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick(2)
    yield* story.press(1, Ui.Up)
    yield* story.press(1, Ui.Menu)
    assert.deepEqual(yield* heard(story, 3), [
      { seat: 0, player: "0", slot: 0, car: 0, ups: 0, boosts: 0 }, { seat: 1, player: "1", slot: 1, car: 1, ups: 1, boosts: 1 },
      "0: 0 plays 0 in 0", "10: 1 plays 1 in 1"
    ])
    assert.deepEqual(yield* story.read(couch => couch.mine), [
      { seat: Seat.first, player: { id: Player.Id.make("0"), slot: 0 } }, { seat: one, player: { id: Player.Id.make("1"), slot: 1 } }
    ])
  }))

  it.effect("ends a HUD with its car, and what outlives the car stays", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick(2)
    yield* story.press(0, Pad.Crash)
    const seats = (all: readonly unknown[]) => all.map(it => typeof it === "string" ? it : (it as { seat: number }).seat)
    assert.deepEqual(seats(yield* heard(story, 3)), [1, "0: 0 plays 0 in 0", "10: 1 plays 1 in 1"])
    yield* story.press(0, Pad.Again)
    assert.deepEqual(seats(yield* heard(story, 3)).toSorted(), [0, "0: 0 plays 0 in 0", 1, "10: 1 plays 1 in 1"].toSorted())
  }))

  it.effect("comes and goes with the seats that play", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick(2)
    yield* story.click(Couch, couch => couch.playing.set(3))
    const all = yield* heard(story, 5)
    assert.deepEqual(all.filter(it => typeof it === "string"), ["0: 0 plays 0 in 0", "10: 1 plays 1 in 1", "20: 2 plays 2 in 2"])
    assert.deepEqual(all.flatMap(it => typeof it === "string" ? [] : [(it as { seat: number }).seat]), [0, 1, two])
    yield* story.click(Couch, couch => couch.playing.set(1))
    const left = yield* heard(story, 5)
    assert.deepEqual(left.filter(it => typeof it === "string"), ["0: 0 plays 0 in 0"])
    assert.strictEqual(left.length, 2)
  }))

  it.effect("stays away once it has freed itself, while its seat plays on", Effect.fnUntraced(function*() {
    class Once extends Node.Service<Once>()("Once", {
      make: Effect.gen(function*() {
        const { id } = yield* Seat.Me
        yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
        yield* say(Effect.succeed(id))
      })
    }) {}
    class Room extends Node.Service<Room>()("Room", {
      make: Effect.gen(function*() {
        const playing = yield* Node.state(2)
        const match = yield* Session.add("Race", Race, { playing: Effect.map(playing.get, first) })
        yield* Seat.each("Once", Once, { in: match })
        return { playing }
      })
    }) {}
    const story = yield* Story.run(page(Room)).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, UiKeys] }, { controls: [PadKeys, UiKeys2] }, { controls: [PadKeys, UiKeys] }])))
    yield* story.press(0, Ui.Back)
    assert.deepEqual(yield* heard(story, 3), [1])
    yield* story.click(Room, room => room.playing.set(3))
    assert.deepEqual(yield* heard(story, 5), [1, 2])
  }))

  it.effect("belongs to the one player of a game for one, whose nodes say nothing of an owner", Effect.fnUntraced(function*() {
    class Ship extends Node.Service<Ship>()("Ship", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
        return { x: x.get }
      })
    }) {}
    class Gauge extends Node.Service<Gauge>()("Gauge", {
      make: Effect.fnUntraced(function*(ship: Node.Observed<typeof Ship>) {
        const { id: seat } = yield* Seat.Me, { slot } = yield* Player.Me
        yield* say(Effect.map(ship.x, x => ({ seat, slot, x })))
      })
    }) {}
    class Solo extends Node.Service<Solo>()("Solo", {
      make: Effect.flatMap(Session.add("Ship", Node.simulation(Ship, { input: [Pad], players: 1 })), match =>
        Seat.follow(Ship, Gauge, { in: match }))
    }) {}
    const story = yield* Story.run(page(Solo)).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.hold(0, Pad.Steer, 1)
    assert.deepEqual(yield* heard(story, 3), [{ seat: 0, slot: 0, x: 3 }])
  }))

  it.live("waits for the room, and plays whom the room says", Effect.fnUntraced(function*() {
    class Remote extends Node.Service<Remote>()("Remote", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Race", Race, { at: Session.room("race") })
        yield* Seat.follow(Car, Hud, { in: match })
        yield* Seat.each("Badges", Badge, { in: match, props: seat => ({ from: seat }) })
        return { link: match.link, mine: match.mine }
      })
    }) {}
    const rooms = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        yield* Effect.sleep("5 millis")
        const [here, there] = yield* Transport.pair()
        const host = yield* openHost(many(Race, { room: "race", seats: 2 }))
        // The room gives this machine the second member, whatever the page calls its seat.
        yield* host.meet("1", there)
        yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.orDie(host.advance()), Effect.sleep("1 millis"))))
        return here
      })
    }))
    yield* Effect.gen(function*() {
      const story = yield* Story.run(page(Remote)).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, UiKeys] }, { controls: [PadKeys, UiKeys2] }])))
      assert.deepEqual(yield* story.read(remote => remote.mine), [])
      assert.deepEqual(yield* heard(story), [])
      for (let i = 0; (yield* story.read(remote => remote.mine)).length === 0; i++) {
        if (i === 200) throw new Error("The page never joined the room")
        yield* story.tick()
        yield* Effect.sleep("1 millis")
      }
      yield* story.press(0, Ui.Up)
      yield* story.press(1, Ui.Up)
      assert.deepEqual(yield* heard(story), [{ seat: 0, player: "1", slot: 1, car: 1, ups: 1, boosts: 0 }, "0: 0 plays 1 in 1"])
    }).pipe(Effect.provide(rooms))
  }))
})

describe("the only seat of a machine", () => {
  it.effect("is everybody, so what it opens last is in front", Effect.fnUntraced(function*() {
    const Panel = (name: string, capture: typeof Input.capture) => class extends Node.Service<any>()(name, {
      make: Effect.gen(function*() {
        yield* capture("all")
        yield* Node.connect(Input.pressed(Ui.Up), () => Effect.sync(() => void said.push(name)))
      })
    }) {}
    const Dialog = Panel("Dialog", Seat.anyone.capture as never), Own = Panel("Own", Input.capture)
    class Desk extends Node.Service<Desk>()("Desk", {
      make: Effect.gen(function*() {
        yield* Seat.each("Dialogs", Dialog)
        const own = yield* Seat.group("Own", Own)
        yield* Node.after("1 second", own.spawn(Seat.first))
      })
    }) {}
    const story = yield* Story.run(page(Desk)).pipe(Effect.provide(Input.layer(UiKeys)))
    said = []
    yield* story.press(0, Ui.Up)
    yield* story.tick(60)
    yield* story.press(0, Ui.Up)
    assert.deepEqual(said, ["Dialog", "Own"])
  }))
})

describe("branches that a page opens itself", () => {
  class Menu extends Node.Service<Menu>()("Menu", {
    make: Effect.gen(function*() {
      const { id } = yield* Seat.Me
      yield* Input.capture("all")
      yield* Node.connect(Input.pressed(Ui.Back), () => Node.free)
      return { id }
    })
  }) {}
  class Pause extends Node.Service<Pause>()("Pause", {
    make: Effect.gen(function*() {
      const menus = yield* Seat.group("Menus", Menu)
      yield* Node.connect(Seat.anyone.pressed(Ui.Menu), ({ by }) => menus.spawn(by))
      const match = yield* Session.add("Race", Race)
      yield* Seat.follow(Car, Hud, { in: match })
      return { open: Effect.map(menus.all, all => all.map(({ id }) => id)), close: menus.free(({ id }) => id === one), wrong: menus.spawn(two) }
    })
  }) {}
  const open = Story.run(page(Pause)).pipe(Effect.provide(Input.layerSeats([{ controls: [PadKeys, UiKeys] }, { controls: [PadKeys, UiKeys2] }])))
  const boosts = (all: readonly unknown[]) => all.map(it => (it as { boosts: number }).boosts)

  it.effect("hold back what their own seat does and nobody else's", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick(2)
    yield* story.press(1, Ui.Menu)
    assert.deepEqual(yield* story.read(pause => pause.open), [1])
    const before = boosts(yield* heard(story))
    yield* story.press(0, Pad.Boost)
    yield* story.press(1, Pad.Boost)
    yield* story.press(0, Ui.Back)
    assert.deepEqual(boosts(yield* heard(story, 2)), [before[0]! + 1, before[1]!])
    assert.deepEqual(yield* story.read(pause => pause.open), [1])
    yield* story.press(1, Ui.Back)
    assert.deepEqual(yield* story.read(pause => pause.open), [])
    yield* story.press(1, Pad.Boost)
    assert.deepEqual(boosts(yield* heard(story, 2)), [before[0]! + 1, before[1]! + 1])
  }))

  it.effect("end when the page says so, and are for seats that exist", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.press(0, Ui.Menu)
    yield* story.press(1, Ui.Menu)
    assert.deepEqual(yield* story.read(pause => pause.open), [0, 1])
    yield* story.click(Pause, pause => pause.close)
    assert.deepEqual(yield* story.read(pause => pause.open), [0])
    yield* story.click(Pause, pause => pause.wrong)
    const failed = yield* Effect.flip(story.tick())
    assert.match(String((failed as { cause: unknown }).cause), /There is no seat 2 at this machine, which has 2/)
  }))
})

describe("bindings of a seat", () => {
  class Settings extends Node.Service<Settings>()("Settings", {
    make: Effect.gen(function*() {
      const { id } = yield* Seat.Me, keys = yield* Input.bindings
      const first = yield* keys.label(Ui.Up)
      yield* Node.connect(Input.pressed(Ui.Menu), () => Effect.flatMap(keys.slots(Ui.Up), ([slot]) => keys.listen(slot!)))
      yield* Node.connect(Input.pressed(Pad.Again), () => keys.reset())
      yield* Node.connect(Input.pressed(Pad.Boost), () => keys.use(Lefty))
      yield* say(Effect.map(Effect.all([keys.label(Ui.Up), keys.listening, keys.slots(Ui.Up)]), ([label, waits, slots]) =>
        ({ id, first, label, waits: waits?.id ?? null, slots: slots.length })))
      return { actions: keys.actions.map(({ id }) => id) }
    })
  }) {}
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.gen(function*() {
      yield* Seat.each("Settings", Settings)
      return { other: Effect.flatMap(Seat.of(one).bindings, keys => keys.label(Ui.Up)) }
    })
  }) {}
  const open = Story.run(page(Screen)).pipe(Effect.provide(Input.layerSeats([{ controls: [UiKeys, PadKeys] }, { controls: [UiKeys2, PadKeys] }])))
  const told = (id: number, label: string, waits: string | null = null) => ({ id, first: id ? "I" : "ArrowUp", label, waits, slots: 1 })

  it.effect("are read, changed and reset without saying which seat it is", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.deepEqual(yield* heard(story), [told(0, "ArrowUp"), told(1, "I")])
    yield* story.press(1, Ui.Menu)
    assert.deepEqual(yield* heard(story), [told(0, "ArrowUp"), told(1, "I", "Ui.Up")])
    yield* story.tap(1, Input.key("KeyP"))
    assert.deepEqual(yield* heard(story), [told(0, "ArrowUp"), told(1, "P")])
    assert.strictEqual(yield* story.read(screen => screen.other), "P")
    yield* story.press(0, Pad.Boost)
    assert.deepEqual(yield* heard(story), [told(0, "U"), told(1, "P")])
    yield* story.press(1, Pad.Again)
    assert.deepEqual(yield* heard(story), [told(0, "U"), told(1, "I")])
  }))

  it.effect("list each action of the page once, though the game lists it too", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick()
    assert.deepEqual(yield* story.look(Settings, settings => settings.actions), [...Object.values(Ui), ...Object.values(Pad)].map(({ id }) => id))
  }))

  const kept = Layer.provideMerge(Input.layerStore({ key: "keys" }), KeyValueStore.layerMemory)
  const up = (seat: number, ...sources: readonly unknown[]) => ({ action: "Ui.Up", sources, seat })

  it.effect("lose only what cannot be read of what was saved", () => Effect.gen(function*() {
    const store = yield* KeyValueStore.KeyValueStore
    const labels = Effect.scoped(Effect.gen(function*() {
      const story = yield* open
      return (yield* heard(story)).map(it => (it as { label: string }).label)
    }))
    const good = up(1, { _tag: "Key", code: "KeyP" })
    // One source of another release takes its whole entry with it, or the seat would have half of its keys.
    for (const bad of [
      up(0, { _tag: "Key", code: "KeyO" }, { _tag: "Voice", word: "up" }), up(0, { _tag: "Pad", button: -1 }), up(-1), { action: "Ui.Up" }, null, "Ui.Up", 7
    ]) {
      yield* store.set("keys", JSON.stringify([bad, good]))
      assert.deepEqual(yield* labels, ["ArrowUp", "P"], JSON.stringify(bad))
      yield* store.set("keys", JSON.stringify([good, bad]))
      assert.deepEqual(yield* labels, ["ArrowUp", "P"], JSON.stringify(bad))
    }
    for (const broken of ["", "[", "null", "{}", JSON.stringify(good)]) {
      yield* store.set("keys", broken)
      assert.deepEqual(yield* labels, ["ArrowUp", "I"], broken)
    }
  }).pipe(Effect.provide(kept)))

  it.effect("are saved as they were before, without what could not be read", () => Effect.gen(function*() {
    const store = yield* KeyValueStore.KeyValueStore, good = up(1, { _tag: "Key", code: "KeyP" })
    yield* store.set("keys", JSON.stringify([{ action: "Ui.Up" }, good]))
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Pad.Boost)
      yield* story.tick(2)
    }))
    assert.deepEqual(JSON.parse((yield* store.get("keys"))!), [good, up(0, { _tag: "Key", code: "KeyU" })])
  }).pipe(Effect.provide(kept)))
})

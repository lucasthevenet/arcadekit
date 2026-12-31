import { Context, Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Mode, Node, Node2D, Player, Seat, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Timeline } from "arcadekit/timeline"
import { does, everywhere, quiet, they, through, ticks } from "./everywhere.ts"
import { hosted } from "./hosted.ts"

const Pad = Input.actions("Pad", {
  Seen: Input.button(), Hit: Input.button()
})

class Shield extends Node.Service<Shield>()("Shield", {
  make: Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Node.process(age.update(n => n + 1))
  })
}) {}

const journal = Effect.map(Node.state<readonly string[]>([]), log => ({
  log: log.get, say: (what: string) => log.update(all => [...all, what])
}))

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.gen(function*() {
    const steps = yield* Node.state(0), { log, say } = yield* journal
    const mood = yield* Mode.make<{ Calm: void; Chase: { readonly speed: number }; Stunned: void }>()("Mood", "Calm", mood => ({
      Calm: Effect.gen(function*() {
        yield* Mode.enter(say("calm"))
        yield* Node.connect(Input.pressed(Pad.Seen), () => mood.go("Chase", { speed: 3 }))
      }),
      Chase: Effect.fn(function*({ speed }) {
        yield* Shield.add("Shield")
        yield* Node.process(steps.update(n => n + speed))
        const gait = yield* Mode.make<{ Run: void; Rest: void }>()("Gait", "Run", gait => ({
          Run: Effect.gen(function*() {
            yield* Mode.enter(say("run"))
            yield* Node.after(ticks(3), gait.go("Rest"))
          }),
          Rest: Effect.gen(function*() {
            yield* Mode.enter(say("rest"))
            yield* Node.after(ticks(2), gait.go("Run"))
          })
        }))
        yield* Node.connect(gait.changed, ({ from, to }) => say(`${from}>${to}`))
        yield* Node.connect(Input.pressed(Pad.Seen), () => mood.go("Chase", { speed: speed + 1 }))
        yield* Node.connect(Input.pressed(Pad.Hit), () => mood.go("Stunned"))
      }),
      Stunned: Node.after(ticks(4), Effect.andThen(say("dizzy"), mood.go("Calm")))
    }))
    yield* Node.connect(mood.changed, ({ from, to }) => say(`${from}>${to}`))
    return { mood: mood.now, steps: steps.get, log, shields: Effect.map(Node.all(Shield), all => all.length) }
  })
}) {}

describe("a mode", () => {
  const Game = Node.simulation(Guard, { input: [Pad], players: 1 })
  const script = [...quiet(1), does(Pad.Hit), does(Pad.Seen), ...quiet(7), does(Pad.Hit), ...quiet(3), does(Pad.Seen), ...quiet(4)]

  it("has its handlers, timers and children only while it is on", () => {
    const seen = through(Game, Guard, script, guard => Effect.all(guard))
    expect(seen.map(it => it.mood).filter((mood, i, all) => mood !== all[i - 1])).toEqual(["Calm", "Chase", "Stunned", "Calm"])
    expect(seen.map(it => it.shields)).toEqual(seen.map(it => it.mood === "Chase" ? 1 : 0))
    expect(seen.at(-1)).toMatchObject({
      steps: 21,
      log: ["calm", "Calm>Chase", "run", "Run>Rest", "rest", "Rest>Run", "run", "Chase>Stunned", "dizzy", "Stunned>Calm", "calm"]
    })
  })

  it("starts over when the node goes to it again", () => {
    const seen = through(Game, Guard, [does(Pad.Seen), ...quiet(2), does(Pad.Seen), ...quiet(3)], guard => Effect.all(guard))
    expect(seen.map(it => it.steps)).toEqual([0, 3, 6, 6, 10, 14, 18])
    expect(seen.at(-1)!.log).toEqual(["calm", "Calm>Chase", "run", "Chase>Chase", "run", "Run>Rest", "rest"])
  })

  it("can ask for all nodes of a class as the game begins", () => {
    class Hill extends Node.Service<Hill>()("Hill", {
      make: Effect.gen(function*() {
        const { log, say } = yield* journal
        yield* Mode.make<{ Dawn: void }>()("Time", "Dawn", () => ({
          Dawn: Mode.enter(Effect.flatMap(Node.all(Shield), all => say(`${all.length} shields`)))
        }))
        yield* Shield.add("Left")
        yield* Shield.add("Right")
        return { log }
      })
    }) {}
    const Hills = Node.simulation(Hill, { players: 1 })
    expect(through(Hills, Hill, quiet(1), hill => hill.log)).toEqual([["2 shields"]])
    everywhere(Hills, quiet(3))
  })

  it("goes on the same from every checkpoint and after every rollback", () => everywhere(Game, script))

  const refuses = (what: RegExp, make: Effect.Effect<unknown, never, any>) => {
    class Bad extends Node.Service<Bad>()("Bad", { make: Effect.asVoid(make) }) {}
    expect(() => through(Node.simulation(Bad, { input: [Pad], players: 1 }), Bad, [does(Pad.Seen)], () => Effect.void)).toThrow(what)
  }

  it("cannot read the node in its body, which runs again when the node has moved on", () => refuses(/run again after a rollback/,
    Effect.gen(function*() {
      const hp = yield* Node.state(3)
      yield* Mode.make<{ On: void }>()("Mode", "On", () => ({ On: Effect.flatMap(hp.get, hp => Node.after(ticks(hp), Effect.void)) }))
    })))

  it("takes data that can be saved, and nothing else", () => {
    const given = (data: unknown) => Effect.gen(function*() {
      const mode = yield* Mode.make<{ Off: void; On: { readonly by: unknown } }>()("Mode", "Off", () => ({ Off: Effect.void, On: () => Effect.void }))
      yield* Node.connect(Input.pressed(Pad.Seen), () => mode.go("On", { by: data }))
    })
    refuses(/A state holds data/, given(() => 1))
    refuses(/A state holds data/, given([Effect.void]))
    refuses(/Mutable containers/, given(new Map()))
  })

  it("says what is wrong with how it is used", () => {
    const one = (body: Effect.Effect<unknown, never, any>) => Mode.make<{ On: void }>()("Mode", "On", () => ({ On: body }))
    refuses(/Mode.enter is for the body of one/, Mode.enter(Effect.void))
    refuses(/Place the node itself/, one(Node2D.place({ x: 1, y: 1 })))
    refuses(/no mode "Gone"/, Mode.make<{ On: void }>()("Mode", "Gone" as "On", () => ({ On: Effect.void })))
    refuses(/changes while a node is made/, Effect.flatMap(one(Effect.void), mode => mode.go("On")))
    refuses(/changes while a node is made/, Mode.make<{ On: void }>()("Mode", "On", mode => ({ On: mode.go("On") })))
  })

  it("frees the whole node with Node.free, and knows its self and its place", () => {
    class Shell extends Node.Service<Shell>()("Shell", {
      make: Effect.gen(function*() {
        const { log, say } = yield* journal
        const self = yield* Node.self
        yield* Node2D.place({ x: 4, y: 2 })
        yield* Mode.make<{ Fly: void; Burst: void }>()("Phase", "Fly", phase => ({
          Fly: Effect.gen(function*() {
            const inner = yield* Node.self
            yield* Mode.enter(Effect.flatMap(Node2D.pose, ({ x }) => say(`${inner.node === self.node} ${x}`)))
            yield* Node.after(ticks(2), phase.go("Burst"))
          }),
          Burst: Node.after(ticks(2), Node.free)
        }))
        return { log }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        const shells = yield* Node.group("Shells", Shell)
        yield* shells.spawn()
        return { shells: Effect.flatMap(shells.all, all => Effect.forEach(all, it => it.log)) }
      })
    }) {}
    const FieldGame = Node.simulation(Field)
    const there = [["true 4"]]
    expect(through(FieldGame, Field, quiet(6), field => field.shells)).toEqual([there, there, there, [], [], []])
    everywhere(FieldGame, quiet(6))
  })
})

describe("a mode in the branch of a player", () => {
  /** It dozes until its player sees something. Then it bites by itself for three ticks, and nobody else hears that. */
  class Fox extends Node.Service<Fox>()("Fox", {
    make: Effect.gen(function*() {
      const { id } = yield* Player.Me, { log, say } = yield* journal
      yield* Node.connect(Input.pressed(Pad.Hit), () => say("yelp"))
      yield* Mode.make<{ Doze: void; Hunt: void }>()("Mood", "Doze", mood => ({
        Doze: Node.connect(Input.pressed(Pad.Seen), () => mood.go("Hunt")),
        Hunt: Effect.gen(function*() {
          const me = yield* Player.Me
          yield* Input.drive(Pad, Effect.succeed({ Hit: true }))
          yield* Input.capture([Pad.Hit])
          yield* Node.connect(Input.pressed(Pad.Hit), () => say(`${me.id === id} bite`))
          yield* Node.after(ticks(3), mood.go("Doze"))
        })
      }))
      return { id, log }
    })
  }) {}
  class Den extends Node.Service<Den>()("Den", {
    make: Effect.gen(function*() {
      const seen = yield* Node.state<readonly (readonly [string, readonly string[]])[]>([]), { log, say } = yield* journal
      yield* Node.connect(Player.anyone.pressed(Pad.Hit), ({ by }) => say(by))
      yield* Mode.make<{ Night: void; Day: void }>()("Time", "Night", time => ({
        Night: Node.after(ticks(2), time.go("Day")),
        Day: Effect.gen(function*() {
          const foxes = yield* Player.each("Foxes", Fox)
          yield* Node.process(Effect.flatMap(foxes.all, all =>
            Effect.flatMap(Effect.forEach(all, fox => Effect.map(fox.log, log => [fox.id, log] as const)), seen.set)))
          yield* Node.after(ticks(12), time.go("Night"))
        })
      }))
      return { foxes: seen.get, log }
    })
  }) {}
  const Game = Node.simulation(Den, { input: [Pad] })
  const still = { a: [], b: [] }
  const script = [
    ...Array.from({ length: 4 }, () => they(still)), they({ a: [Pad.Seen], b: [] }), they({ a: [], b: [Pad.Hit] }), they(still), they(still),
    they({ a: [Pad.Hit], b: [] }), they({ b: [] }), they({ b: [], c: [Pad.Hit] }), they({ b: [], c: [Pad.Hit] }), ...Array.from({ length: 8 }, () => they({ b: [], c: [] }))
  ]

  it("hears, holds back and drives the controls of that player alone", () => {
    const seen = through(Game, Den, script, den => Effect.all([den.foxes, den.log]))
    expect(seen[8]![0]).toEqual([["a", ["yelp", "true bite", "yelp"]], ["b", ["yelp"]]])
    // The den does not hear the bite of the first fox, but the second player in the same tick and the first one after it.
    expect(seen[8]![1]).toEqual(["b", "a"])
    // Whoever comes later gets the place that is free, and a fox of their own.
    expect(seen[12]![0].map(([id]) => id)).toEqual(["c", "b"])
  })

  it("goes on the same from every checkpoint and after every rollback", () => everywhere(Game, script))
})

describe("what the root does once, when a match begins", () => {
  class Crate extends Node.Service<Crate>()("Crate", {
    make: ({ n }: { readonly n: number }) => Effect.succeed({ n })
  }) {}
  type Once = (spawn: Effect.Effect<void>) => Effect.Effect<unknown, never, any>
  /** A game whose root spawns a crate in this way. A crate has the number of the run that spawned it. */
  const crates = (once: Once) => {
    const count = { runs: 0 }
    class Yard extends Node.Service<Yard>()("Yard", {
      make: Effect.gen(function*() {
        const group = yield* Node.group("Crates", Crate)
        yield* once(Effect.suspend(() => Effect.asVoid(group.spawn({ n: ++count.runs })))) as Effect.Effect<unknown>
        return { crates: Effect.map(group.all, all => all.map(({ n }) => n)) }
      })
    }) {}
    return { count, Yard }
  }
  const entering: Once = spawn => Mode.make<{ Open: void }>()("Phase", "Open", () => ({ Open: Mode.enter(spawn) }))
  const playing: Once = spawn => Timeline.make({ autoplay: true, play: Timeline.sequence(Timeline.call(spawn), Timeline.wait("1 minute")) })

  for (const [what, once] of [["enters its first mode", entering], ["plays a timeline by itself", playing]] as const) {
    it.effect(`${what} once for a match, a load and a second tree`, () => Effect.gen(function*() {
      const { count, Yard } = crates(once), Game = Node.simulation(Yard)
      const session = yield* Session.run(Game)
      yield* session.tick()
      expect([session.read(yard => yard.crates), count.runs]).toEqual([[1], 1])
      const save = session.checkpoint(), loaded = yield* Session.run(Game, { resume: save })
      expect([loaded.read(yard => yard.crates), loaded.checkpoint(), count.runs]).toEqual([[1], save, 1])
      // Whoever reads a commit that the match has left gets a second tree.
      const past = session.state.game
      yield* session.tick()
      expect([past.read(yard => yard.crates), count.runs]).toEqual([[1], 1])
    }))

    it(`${what} once for a match and its pages`, () => {
      const { count, Yard } = crates(once)
      const match = hosted(Node.simulation(Yard, { authority: "server" }), Context.empty(), ["0"], {}, () => ({})), page = match.page(["0"])
      for (let i = 0; i < 3; i++) {
        match.tick()
        page.telling.hear(match.news, page.ids, match.state)
        page.showing.read(page.telling.packet(match.state)!)
        page.ahead(2)
        const { sure, view } = page.showing.eye(page.ids)!
        const shown = [match.state.game, sure, view].map(view => view.read(yard => (yard as { readonly crates: Effect.Effect<readonly number[]> }).crates))
        expect([...shown, count.runs]).toEqual([[1], [1], [1], 1])
      }
    })
  }

  it("shows a page what the room has worked out, and not what the page would", () => {
    let runs = 0
    class Sign extends Node.Service<Sign>()("Sign", {
      make: Effect.gen(function*() { return { shown: yield* Known.reveal(Effect.sync(() => ++runs)) } })
    }) {}
    const match = hosted(Node.simulation(Sign, { authority: "server" }), Context.empty(), ["0"], {}, () => ({})), page = match.page(["0"])
    match.tick()
    const before = runs
    page.telling.hear(match.news, page.ids, match.state)
    page.showing.read(page.telling.packet(match.state)!)
    const shown = page.showing.eye(page.ids)!.sure.read(sign => (sign as { readonly shown: Effect.Effect<number> }).shown)
    expect([shown, runs]).toEqual([before, before])
  })
})

describe("the clips of an animation", () => {
  const Cat = Animation.sprites({
    sheet: Animation.sheet({ width: 8, height: 8, columns: 4, rows: 1 }), initial: "Sit",
    clips: { Sit: { frames: [0], ticks: 4 }, Pounce: { frames: [1, 2], ticks: 2, blend: 2, markers: { Land: 2 }, loop: false } }
  })
  class Hunter extends Node.Service<Hunter>()("Hunter", {
    make: Effect.gen(function*() {
      const body = yield* Animation.add("Body", Cat), { log, say } = yield* journal
      const mood = yield* Mode.make<{ Sit: void; Pounce: void }>()("Mood", "Sit", mood => ({
        Sit: Effect.gen(function*() {
          yield* Mode.enter(body.play("Sit"))
          yield* Node.connect(Input.pressed(Pad.Seen), () => mood.go("Pounce"))
        }),
        Pounce: Effect.gen(function*() {
          yield* Mode.enter(body.play("Pounce"))
          const dust = yield* Animation.add("Dust", Cat)
          yield* Mode.enter(dust.play("Pounce"))
          yield* Node.connect(body.markers.Land, () => say("land"))
          yield* Node.connect(dust.markers.Land, () => say("dust"))
          yield* Node.connect(body.ended, () => mood.go("Sit"))
        })
      }))
      return { mood: mood.now, clip: body.clip, log }
    })
  }) {}
  const Game = Node.simulation(Hunter, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Seen), ...quiet(7), does(Pad.Seen), ...quiet(3)]

  it("follow the mode of their node, or play in it and end with it", () => {
    const seen = through(Game, Hunter, script, cat => Effect.all(cat))
    expect(seen.map(it => it.clip)).toEqual(seen.map(it => it.mood))
    expect(seen.map(it => it.mood)).toContain("Pounce")
    expect(seen[9]).toMatchObject({ mood: "Sit" })
    // The dust is a node that the mode added, so it starts a tick after the cat.
    expect(seen.map(it => it.log.length).slice(2, 7)).toEqual([0, 1, 2, 2, 2])
    expect(seen[9]!.log).toEqual(["land", "dust"])
    everywhere(Game, script)
  })
})

const Menu = Input.actions("Menu", { Open: Input.button(), Close: Input.button() })
const MenuKeys = Input.bind(Menu, { Open: [], Close: [] })

it.effect("a page has screens as modes, and what one forks or captures ends with it", () => Effect.gen(function*() {
  const heard: string[] = []
  const lasting = (name: string) => Node.fork(Effect.onInterrupt(Effect.never, () => Effect.sync(() => heard.push(`${name} stopped`))))
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Node.connect(Seat.anyone.pressed(Menu.Close), () => Effect.sync(() => heard.push("page")))
      const screen = yield* Mode.make<{ Title: void; Options: { readonly tab: string } }>()("Screen", "Title", screen => ({
        Title: Effect.gen(function*() {
          yield* lasting("title")
          yield* Node.connect(Seat.anyone.pressed(Menu.Open), () => screen.go("Options", { tab: "sound" }))
        }),
        Options: Effect.fn(function*({ tab }) {
          yield* Seat.anyone.capture("all")
          yield* Mode.enter(Effect.sync(() => heard.push(tab)))
          yield* Node.connect(Seat.anyone.pressed(Menu.Open), () => lasting("options"))
          yield* Node.connect(Seat.anyone.pressed(Menu.Close), () => screen.go("Title"))
        })
      }))
      return { screen: screen.now }
    })
  }) {}
  const story = yield* Story.run(Browser.surface(Page, { size: [10, 10] })).pipe(Effect.provide(Input.layer(MenuKeys)))
  /** What was forked stops beside the tick. */
  const press = (action: Input.Pressable) => Effect.gen(function*() {
    heard.length = 0
    yield* story.press(0, action)
    yield* story.tick(1)
    yield* Effect.promise(() => new Promise(done => setTimeout(done, 5)))
    return [yield* story.read(page => page.screen), ...heard.toSorted()]
  })
  yield* story.tick(1)
  expect(yield* press(Menu.Close)).toEqual(["Title", "page"])
  expect(yield* press(Menu.Open)).toEqual(["Options", "sound", "title stopped"])
  expect(yield* press(Menu.Open)).toEqual(["Options"])
  expect(yield* press(Menu.Close)).toEqual(["Title", "options stopped", "page"])
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)))

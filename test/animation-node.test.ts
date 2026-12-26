/** An animation as a node: what it says while it plays, and that it is saved and corrected with the game. */
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser } from "arcadekit/browser"
import { Property, Story } from "arcadekit/testing"

const Pad = Input.actions("Hunt", { Pounce: Input.button([Input.key("Space")]), Startle: Input.button() })
const you = Player.Id.make("0")

const Fox = Animation.define({
  name: "Fox", initial: "Sit",
  clips: {
    Sit: { frames: [0, 1], ticks: 2, on: { Startle: "Faint" }, markers: [{ tick: 4, name: "Blink" }] },
    Pounce: { frames: [2, 3], ticks: 2, next: { to: "Sit", blend: 2 }, markers: [{ tick: 2, name: "Land" }, { tick: 4, name: "Rise" }] },
    Faint: { frames: [4], ticks: 2, loop: false }
  }
})

class Hunter extends Node.Service<Hunter>()("Hunter", {
  make: Effect.gen(function*() {
    const log = yield* Node.state<readonly string[]>([])
    const write = Effect.fnUntraced(function*(what: string) {
      const tick = yield* Node.tick
      yield* log.update(all => [...all, `${tick} ${what}`])
    })
    const body = yield* Animation.add("Body", Fox)
    yield* Node.connect(body.marked, write)
    yield* Node.connect(body.finished, Effect.fnUntraced(function*(clip) {
      yield* write(`${clip} ends in ${yield* body.clip}`)
    }))
    yield* Node.connect(Node.pressed(Pad.Pounce), () => body.play("Pounce"))
    yield* Node.connect(Node.pressed(Pad.Startle), () => body.send("Startle"))
    return { body, log: log.get }
  })
}) {}
const Hunt = Node.simulation(Hunter, { input: [Pad] })

describe("Animation.add", () => {
  it.effect("says which markers it passes and which clips end, but not that a clip loops", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Hunt)
    story.tick(5)
    expect(story.read(hunter => hunter.log)).toEqual(["4 Blink"])
    // A press takes two ticks: one with the button down and one after it is let go.
    story.press(you, Pad.Pounce)
    story.tick(2)
    expect(story.read(hunter => hunter.log)).toEqual(["4 Blink", "7 Land", "9 Rise", "9 Pounce ends in Sit"])
    expect(Fox.sample(story.read(hunter => hunter.body.state)).map(({ clip }) => clip)).toEqual(["Pounce"])
    story.press(you, Pad.Startle)
    story.tick(5)
    expect(story.read(hunter => hunter.log).slice(4)).toEqual(["11 Faint ends in Faint"])
    expect(Fox.finished(story.read(hunter => hunter.body.state))).toBe(true)
  }))

  it.effect("goes on with a clip that plays already, unless it is told to start over", () => Effect.gen(function*() {
    class Dog extends Node.Service<Dog>()("Dog", {
      make: Effect.gen(function*() {
        const lazy = yield* Animation.add("Lazy", Fox), eager = yield* Animation.add("Eager", Fox)
        yield* Node.process(Effect.andThen(lazy.play("Pounce"), eager.play("Pounce", { restart: true })))
        return { ticks: Effect.map(Effect.all([lazy.state, eager.state]), all => all.map(({ tick }) => tick)) }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Dog))
    story.tick(3)
    expect(story.read(dog => dog.ticks)).toEqual([3, 1])
  }))

  it.effect("lets whoever hears it play the next clip, or end the node it is in", () => Effect.gen(function*() {
    class Ghost extends Node.Service<Ghost>()("Ghost", {
      make: Effect.gen(function*() {
        const body = yield* Animation.add("Body", Fox)
        yield* body.play("Faint")
        yield* Node.connect(body.finished, clip => clip === "Faint" ? body.play("Pounce") : Effect.void)
        yield* Node.connect(body.marked, marker => marker === "Rise" ? Node.free : Effect.void)
        return { clip: body.clip }
      })
    }) {}
    class Attic extends Node.Service<Attic>()("Attic", {
      make: Effect.gen(function*() {
        const ghosts = yield* Node.group("Ghosts", Ghost)
        yield* ghosts.spawn()
        return { clips: Effect.flatMap(ghosts.all, all => Effect.all(all.map(({ clip }) => clip))) }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Attic))
    const clips: (readonly string[])[] = []
    for (let i = 0; i < 6; i++) {
      story.tick()
      clips.push(story.read(attic => attic.clips))
    }
    expect(clips).toEqual([["Faint"], ["Pounce"], ["Pounce"], ["Pounce"], ["Pounce"], []])
  }))

  it.effect("goes on from a checkpoint in the middle of a blend as if nothing had happened", () => Effect.gen(function*() {
    const story = yield* Story.simulate(Hunt)
    story.press(you, Pad.Pounce)
    story.tick(3)
    expect(story.read(hunter => hunter.body.state).blend).not.toBeNull()
    const saved = story.checkpoint()
    story.tick(9)
    const end = story.checkpoint()
    story.restore(saved)
    story.tick(9)
    expect(story.checkpoint()).toBe(end)
    // A clip that this build does not have is refused where it is loaded, not where it is drawn.
    expect(() => story.restore(saved.replaceAll('"Sit"', '"Nap"'))).toThrow()
  }))

  it.effect("plays the same after every rollback", () => Property.check(Hunt, { maxTicks: 40, runs: 25, checkpointEvery: 7 }), 60_000)

  it.effect("shows a page what it plays and says, and nothing that could change the game", () =>
    Effect.scoped(Effect.gen(function*() {
      const seen: string[] = []
      class Page extends Node.Service<Page>()("Page", {
        make: Effect.gen(function*() {
          const match = yield* Session.add("Match", Session.local(Hunt))
          // A node of a page plays one of its own too, such as a flag that only this screen shows.
          const flag = yield* Animation.add("Flag", Fox)
          yield* Node.follow(Hunter, HunterView, { in: match })
          return { flag: flag.state }
        })
      }) {}
      class HunterView extends Node.Service<HunterView>()("HunterView", {
        make: Effect.fnUntraced(function*({ body }: Node.Observed<typeof Hunter>) {
          expect(["state", "clip", "marked", "finished", "play", "send"].filter(key => key in body))
            .toEqual(["state", "clip", "marked", "finished"])
          yield* Node.connect(body.marked, marker => Effect.sync(() => seen.push(marker)))
          return { frames: Effect.map(body.state, state => Fox.sample(state).map(({ frame }) => frame)) }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Page, h => h.div()))
      yield* story.tick(6)
      expect(seen).toEqual(["Blink"])
      expect(yield* story.look(HunterView, view => view.frames)).toEqual([1])
      expect((yield* story.read(page => page.flag)).cycle).toBe(1)
    })))
})

/**
 * What is heard on a page that predicts, in a room that disagrees. Player "0" of the page hits a barrel, and what the
 * rival did a moment before arrives some ticks later. A shield that came first makes the hit miss.
 */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many } from "./hosting.ts"
import { inRoom, pressing } from "./page-room.ts"

const Pad = Input.actions("Arena", { Hit: Input.button(), Shield: Input.button(), Knock: Input.button() })
const PadKeys = Input.bind(Pad, { Hit: [Input.key("KeyE")], Shield: [], Knock: [] })

/** It goes with its barrel. */
class Fuse extends Node.Service<Fuse>()("Fuse", { make: Effect.succeed({ length: 3 }) }) {}
class Barrel extends Node.Service<Barrel>()("Barrel", {
  make: Effect.gen(function*() {
    yield* Fuse.add("Fuse")
    const dents = yield* Node.state(0), broken = yield* Node.signal<number>()
    return { size: 1, dents: dents.get, broken, hit: (force: number) => Effect.andThen(dents.update(dents => dents + 1), broken.emit(force)) }
  })
}) {}
/** What is left for the player who hit first. */
class Prize extends Node.Service<Prize>()("Prize", { make: ({ for: player }: { readonly for: string }) => Effect.succeed({ player }) }) {}
/** It is there for two ticks, which is less than the round trip. */
class Spark extends Node.Service<Spark>()("Spark", {
  make: Effect.gen(function*() {
    const out = yield* Node.signal()
    yield* Node.after("33 millis", Effect.andThen(out.emit(), Node.free))
    return { size: 1, out }
  })
}) {}
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const barrels = yield* Node.group("Barrels", Barrel), prizes = yield* Node.group("Prizes", Prize)
    const first = yield* Node.state<string | null>(null), sparks = yield* Node.group("Sparks", Spark)
    yield* barrels.spawn()
    yield* Node.connect(Player.anyone.pressed(Pad.Hit), Effect.fnUntraced(function*({ by }) {
      if ((yield* first.get) !== null) return
      yield* first.set(by)
      // The last thing it says, in the tick in which it goes.
      for (const barrel of yield* barrels.all) yield* barrel.hit(by === "0" ? 0.25 : 0.75)
      yield* barrels.free()
      yield* prizes.spawn({ for: by })
      yield* sparks.spawn()
    }))
    yield* Node.connect(Player.anyone.pressed(Pad.Knock), () => Effect.gen(function*() {
      for (const barrel of yield* barrels.all) yield* barrel.hit(0.5)
    }))
    yield* Node.connect(Player.anyone.pressed(Pad.Shield), ({ by }) => first.update(who => who ?? by))
    return { first: first.get }
  })
}) {}

const sound = (name: string) => Asset.sound(`/${name}.ogg`), nameOf = (url: string) => url.replace(/^\/|\.ogg$/g, "")
type Make<A> = (node: A) => Effect.Effect<unknown, never, any>
interface Views {
  readonly barrel?: Make<Node.Observed<typeof Barrel>>
  readonly prize?: Make<Node.Observed<typeof Prize>>
  readonly spark?: Make<Node.Observed<typeof Spark>>
}
interface Told {
  /** The tick of the page, counted from the hit. */
  readonly at: number
  readonly what: string
}
/** Make the hit, and say what the device was told from then on. `each` runs before every tick. */
const hit = async (
  { barrel = () => Effect.void, prize = () => Effect.void, spark }: Views, rival: Input.Frame = Input.neutral,
  { each = () => {}, page, drops, ...settings }: Audio.SilentSettings & {
    readonly each?: (tick: number) => void
    /** The room drops the page before this tick, counted from the hit. */
    readonly drops?: number
    /** What the page adds, around what follows the match. */
    readonly page?: (follow: (match: Session.Match<any>) => Effect.Effect<void, never, any>, match: Effect.Effect<Session.Match<any>, never, any>) =>
      Effect.Effect<unknown, never, any>
  } = {}
) => {
  const arena = many(Node.simulation(Arena, { input: [Pad] }), { room: "room", seats: 2 })
  const before: string[] = [], after: Told[] = [], traces: Audio.Trace[] = []
  let at = -1, open = true
  const say = (what: string) => { if (at < 0) before.push(what); else after.push({ at, what }) }
  class BarrelView extends Node.Service<BarrelView>()("BarrelView", {
    make: (it: Node.Observed<typeof Barrel>) => {
      say("a barrel")
      return Effect.asVoid(barrel(it)) as Effect.Effect<void, never, Audio.Mixer>
    }
  }) {}
  class PrizeView extends Node.Service<PrizeView>()("PrizeView", {
    make: (it: Node.Observed<typeof Prize>) => {
      say(`a prize for ${it.player}`)
      return Effect.asVoid(prize(it)) as Effect.Effect<void, never, Audio.Mixer>
    }
  }) {}
  class SparkView extends Node.Service<SparkView>()("SparkView", {
    make: (it: Node.Observed<typeof Spark>) => {
      say("a spark")
      return Effect.asVoid(spark!(it)) as Effect.Effect<void, never, Audio.Mixer>
    }
  }) {}
  const follow = (match: Session.Match<any>) => Effect.andThen(
    Effect.andThen(Node.follow(Barrel, BarrelView, { in: match }), Node.follow(Prize, PrizeView, { in: match })),
    spark ? Node.follow(Spark, SparkView, { in: match }) : Effect.void)
  const match = Session.add("Arena", arena.game, { at: Session.room("room") })
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.asVoid(page ? page(follow as never, match as never) : Effect.flatMap(match, follow as never)) as Effect.Effect<void, never, Audio.Mixer>
  }) {}
  const device = Audio.silent({
    ...settings, trace: event => {
      if (!open) return
      traces.push(event)
      if ("url" in event) say(`${nameOf(event.url)} ${event._tag}`)
    }
  })
  await inRoom(arena, Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)), Effect.provide(device)) as never,
    ({ story, beat, host }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Hit, true)
      for (at = 0; at < 30; at++) {
        each(at)
        if (at === drops) yield* host.leave("0")
        yield* story.tick()
        yield* beat(1, at === 0 ? rival : Input.neutral)
      }
      // Whatever still plays stops when the page is closed.
      open = false
    }) as never)
  return { before, after, told: after.map(({ what }) => what), traces }
}
const missed = pressing(Pad.Shield)
const hum = sound("hum"), jingle = sound("jingle")
const humming = () => Audio.Sound.add("Hum", { clip: hum, loop: true })

describe("a guess that was right", () => {
  it("is heard when every machine agrees on it, and not when it is seen", async () => {
    const { before, after, told } = await hit({ barrel: humming, prize: () => Audio.Sound.add("Jingle", { clip: jingle, loop: true }) })
    expect(before).toEqual(["a barrel", "hum Start"])
    expect(told).toHaveLength(3)
    expect(told).toEqual(expect.arrayContaining(["a prize for 0", "hum Stop", "jingle Start"]))
    const [seen, ...heard] = after
    expect(seen!.what).toBe("a prize for 0")
    // The round trip takes four ticks. One more or less is how the two loops of this test interlock.
    for (const { at } of heard) expect(at - seen!.at).toBeGreaterThanOrEqual(3)
    expect(heard[0]!.at).toBe(heard[1]!.at)
  })

  it("is where it would be when the view is made again because of a wrong guess", async () => {
    const said: { readonly view: number; readonly at: number }[] = []
    let views = 0
    await hit({ barrel: () => Effect.gen(function*() {
      const view = ++views, hum = yield* Audio.Sound.add("Hum", { clip: sound("hum") })
      yield* Node.process(Effect.flatMap(hum.position(), at => Effect.sync(() => void said.push({ view, at }))))
    }) }, missed, { length: "10 seconds", latency: 40 })
    const last = said.findLast(it => it.view === 1)!, next = said.find(it => it.view === 2)!
    expect(views).toBe(2)
    expect(last.at).toBeGreaterThan(0)
    expect(next.at).toBeGreaterThan(last.at)
    const steps = said.filter(it => it.view === 2).map(it => it.at)
    for (const [i, at] of steps.entries()) if (i) expect(at - steps[i - 1]!).toBeCloseTo(1 / 60, 9)
  })

  it("ends what its view still plays, although that view goes on with its ending", async () => {
    const { told } = await hit({
      barrel: () => Effect.andThen(Node.ending(Effect.never), humming())
    })
    expect(told).toEqual(["a prize for 0", "hum Stop"])
  })
})

describe("the last word of a node", () => {
  const shots = (traces: readonly Audio.Trace[]) => traces.flatMap(it => it._tag === "Start" && !it.loop ? [`${nameOf(it.url)} at ${it.gain}`] : [])
  const crack = sound("crack")
  type Barrels = NonNullable<Views["barrel"]>
  const cracking: Barrels = barrel => Audio.cue(barrel.broken.confirmed, crack, force => ({ gain: force }))

  it("is heard once every machine agrees on it, although its view is gone", async () => {
    const { after, traces } = await hit({ barrel: cracking })
    expect(shots(traces)).toEqual(["crack at 0.25"])
    const seen = after.find(({ what }) => what === "a prize for 0")!, heard = after.find(({ what }) => what === "crack Start")!
    expect(heard.at - seen.at).toBeGreaterThanOrEqual(3)
  })

  it("is that of the rival who was first", async () => {
    const { traces } = await hit({ barrel: cracking }, pressing(Pad.Hit))
    expect(shots(traces)).toEqual(["crack at 0.75"])
  })

  it("is not heard when it was never said", async () => {
    const { told, traces } = await hit({ barrel: cracking }, missed)
    expect(told).toEqual(["a prize for 0", "a barrel"])
    expect(shots(traces)).toEqual([])
  })

  it("is left to the new view when that end was wrong, so nothing is heard twice", async () => {
    // The shield and the knock arrive together, and the knock is for the barrel that is there again.
    const both = { ...missed, actions: { ...missed.actions, ...pressing(Pad.Knock).actions } }
    const { told, traces } = await hit({ barrel: cracking }, both)
    expect(told).toEqual(["a prize for 0", "a barrel", "crack Start"])
    expect(shots(traces)).toEqual(["crack at 0.5"])
  })

  it("is heard once by a view that plays its ending, and by one that is long gone", async () => {
    for (const ending of [Effect.never, Effect.sleep("1 millis")]) {
      const { traces } = await hit({ barrel: barrel => Effect.andThen(Node.ending(ending), cracking(barrel)) })
      expect(shots(traces)).toEqual(["crack at 0.25"])
    }
  })

  it("is that of a node which is gone before every machine agrees that it came", async () => {
    const { told, traces } = await hit({ spark: spark => Audio.cue(spark.out.confirmed, sound("fizz")) })
    expect(told).toContain("a spark")
    expect(shots(traces)).toEqual(["fizz at 1"])
    const wrong = await hit({ spark: spark => Audio.cue(spark.out.confirmed, sound("fizz")) }, missed)
    expect(wrong.told).toContain("a spark")
    expect(shots(wrong.traces)).toEqual([])
  })

  it("is asked about the node as it was", async () => {
    const asked: unknown[] = []
    await hit({
      barrel: barrel => Audio.cue(barrel.broken.confirmed, crack, force => Effect.gen(function*() {
        asked.push(force, yield* barrel.dents, yield* Node.confirmed(barrel.dents), barrel.size)
        return {}
      }))
    })
    // The last commit that has the barrel is the one before the hit, which is in no commit of its own.
    expect(asked).toEqual([0.25, 0, 0, 1])
  })

  it.each([
    ["in the plane", (at: Effect.Effect<number>) => Node2D.bind(Effect.map(at, x => ({ x, y: 0 }))), Audio.point2D({ near: 50 }),
      Effect.andThen(Node2D.place({ x: 0, y: 0 }), Audio.ears2D)],
    ["in space", (at: Effect.Effect<number>) => Node3D.bind(Effect.map(at, x => ({ x, y: 0, z: 0 }))), Audio.point3D({ near: 50 }),
      Effect.andThen(Node3D.place({ x: 0, y: 0, z: 0 }), Audio.ears3D)]
  ] as const)("comes from where the node was %s", async (_, bind, from, ears) => {
    let x = 100
    const { traces } = await hit({
      barrel: barrel => Effect.andThen(bind(Effect.sync(() => x)), Audio.cue(barrel.broken.confirmed, crack, () => ({ from })))
    }, Input.neutral, {
      each: tick => { if (tick === 2) x = 900 },
      page: (follow, match) => Effect.gen(function*() {
        yield* follow(yield* match)
        yield* Node.box("Ears", ears, Effect.void)
      })
    })
    expect(traces).toMatchObject([{ _tag: "Start", look: { near: 0.5, pan: 1 } }])
  })

  it("is nothing for whatever else heard the signal, whose node is gone", async () => {
    const heard: number[] = []
    const { traces } = await hit({
      barrel: barrel => Effect.andThen(cracking(barrel), Node.connect(barrel.broken.confirmed, force => Effect.sync(() => void heard.push(force))))
    })
    expect(shots(traces)).toEqual(["crack at 0.25"])
    expect(heard).toEqual([])
  })

  it("is all in one order with what goes on", async () => {
    const jingling = () => Audio.Sound.add("Jingle", { clip: jingle, loop: true })
    const { told } = await hit({ barrel: barrel => Effect.andThen(humming(), cracking(barrel)), prize: jingling })
    expect(told).toEqual(["a prize for 0", "crack Start", "hum Stop", "jingle Start"])
  })
})

it("is nothing that a view says itself, before every machine agrees that its node came", async () => {
  const beeping = () => Effect.gen(function*() {
    const now = yield* Node.signal()
    yield* Node.process(now.emit())
    yield* Audio.cue(now, sound("beep"))
  })
  const right = await hit({ prize: beeping }), beeps = right.after.filter(({ what }) => what === "beep Start")
  expect(right.told[0]).toBe("a prize for 0")
  expect(beeps[0]!.at - right.after[0]!.at).toBeGreaterThanOrEqual(3)
  expect(beeps.length).toBeGreaterThan(10)
  const wrong = await hit({ prize: beeping }, missed)
  expect(wrong.told).toEqual(["a prize for 0", "a barrel"])
})

it("knows where a cue is when that goes, and nothing follows from it", async () => {
  const barrel = (it: Node.Observed<typeof Barrel>) => Effect.gen(function*() {
    const phase = yield* Mode.make<{ Calm: void; Wild: void }>()("Phase", "Calm", () => ({
      Calm: Audio.cue(it.broken.confirmed, sound("crack"), { from: Audio.point2D() }), Wild: humming()
    }))
    yield* Node.after("100 millis", phase.go("Wild"))
  })
  const { before } = await hit({ barrel })
  expect(before).toEqual(["a barrel", "hum Start"])
})

it("does not begin for a node that is gone before every machine agrees that it came", async () => {
  let ticks = 0
  const { told } = await hit({
    spark: () => Effect.andThen(Node.process(Effect.sync(() => void ticks++)), Audio.Sound.add("Spark", { clip: sound("spark") }))
  })
  expect(told).toContain("a spark")
  expect(ticks).toBeGreaterThan(0)
  expect(ticks).toBeLessThan(4)
  expect(told).not.toContain("spark Start")
})

describe("a guess that was wrong", () => {
  it("makes no sound for a node that never came", async () => {
    const { told } = await hit({ barrel: humming, prize: () => Audio.Sound.add("Jingle", { clip: jingle }) }, pressing(Pad.Hit))
    expect(told.filter(it => it.startsWith("a prize"))).toEqual(["a prize for 0", "a prize for 1"])
    expect(told.filter(it => it === "jingle Start")).toHaveLength(1)
    expect(told.indexOf("jingle Start")).toBeGreaterThan(told.indexOf("a prize for 1"))
  })

  it("tells nothing either about a clip that cannot load", async () => {
    let ends = 0
    const { told } = await hit({
      prize: () => Effect.gen(function*() {
        const { driver } = yield* Audio.Mixer
        Object.assign(driver, { load: () => Effect.fail(new Audio.AudioError({ reason: "decode" })) })
        const { ended } = yield* Audio.Sound.add("Jingle", { clip: jingle })
        yield* Node.connect(ended, () => Effect.sync(() => void ends++))
      })
    }, missed)
    expect(told).toEqual(["a prize for 0", "a barrel"])
    expect(ends).toBe(0)
  })

  it("does not interrupt what goes on, and the new view has it", async () => {
    let views = 0
    const { told, traces } = await hit({
      barrel: () => Audio.Sound.add("Hum", { clip: hum, loop: true, pan: views++, gain: views })
    }, missed)
    expect(told).toEqual(["a prize for 0", "a barrel"])
    expect(traces.slice(1)).toEqual([{ _tag: "Gain", id: 0, to: 2 }, { _tag: "Look", id: 0, look: { near: 1, pan: 1, lowpass: undefined } }])
  })

  it("does not interrupt what has a place either, and does not move it", async () => {
    const humAt = Audio.Sound.add("Hum", { clip: hum, loop: true, from: Audio.point2D({ near: 10 }) })
    for (const barrel of [() => humAt, () => Effect.andThen(Node.ending(Effect.never), humAt)]) {
      const { told, traces } = await hit({ barrel }, missed, {
        page: (follow, match) => Effect.gen(function*() {
          yield* follow(yield* match)
          yield* Node.box("Ears", Effect.andThen(Node2D.place({ x: 20, y: 0 }), Audio.ears2D), Effect.void)
        })
      })
      expect(told).toContain("a prize for 0")
      expect(told).not.toContain("hum Stop")
      expect(traces.filter(it => it._tag === "Look")).toEqual([])
      expect(traces.filter(it => it._tag === "Start")).toMatchObject([{ look: { near: 0.5, pan: -1 } }])
    }
  })

  it("does not interrupt a part of a node that is followed by itself", async () => {
    class FuseView extends Node.Service<FuseView>()("FuseView", {
      make: (_: Node.Observed<typeof Fuse>) => Effect.asVoid(humming()) as Effect.Effect<void, never, Audio.Mixer>
    }) {}
    const barrel = () => Node.follow(Fuse, FuseView)
    expect((await hit({ barrel }, missed)).told).toEqual(["a prize for 0", "a barrel"])
    expect((await hit({ barrel })).told).toEqual(["a prize for 0", "hum Stop"])
  })

  it("leaves what is silent in its place", async () => {
    const loud = { now: 0 }
    const { traces } = await hit({
      barrel: () => Audio.Sound.add("Hum", { clip: hum, loop: true, gain: Effect.sync(() => loud.now) })
    }, missed, { each: tick => { if (tick === 20) loud.now = 1 } })
    expect(traces).toHaveLength(1)
    const [start] = traces as [Extract<Audio.Trace, { _tag: "Start" }>]
    // It began when the barrel was confirmed, which was within the first ticks of the page.
    expect(start.offset).toBeGreaterThan(40 / 60)
  })

  it("does not repeat what had come to its end, and says so to the new view", async () => {
    const ends: number[] = []
    let views = 0
    const { before, told } = await hit({
      barrel: () => Effect.gen(function*() {
        const view = views++, { ended } = yield* Audio.Sound.add("Voice", { clip: sound("voice") })
        yield* Node.connect(ended, () => Effect.sync(() => void ends.push(view)))
      })
    }, missed, { length: "100 millis" })
    expect(before).toEqual(["a barrel", "voice Start", "voice End"])
    expect(told).toEqual(["a prize for 0", "a barrel"])
    expect(ends).toEqual([0, 1])
  })

  it("gives back a voice that was lost meanwhile", async () => {
    const alarm = { now: false }
    const { told, traces } = await hit({ barrel: humming }, missed, {
      maxVoices: 1, each: tick => { alarm.now = tick === 2 },
      page: (follow, match) => Effect.andThen(Effect.flatMap(match, follow), Audio.Sound.add("Alarm", {
        clip: sound("alarm"), loop: true, playing: Effect.sync(() => alarm.now)
      }))
    })
    expect(told).toEqual(["a prize for 0", "hum Stop", "alarm Start", "a barrel", "alarm Stop", "hum Start"])
    const [first, again] = traces.filter((it): it is Extract<Audio.Trace, { _tag: "Start" }> => it._tag === "Start" && it.url === "/hum.ogg")
    expect(again!.offset).toBeCloseTo((again!.at - first!.at) % 1, 5)
  })

  it("ends what the new view does not ask for", async () => {
    let views = 0
    const modes = await hit({
      barrel: () => Mode.make<{ Calm: void; Wild: void }>()("Phase", views++ === 0 ? "Wild" : "Calm", () => ({ Calm: Effect.void, Wild: humming() }))
    }, missed)
    expect(modes.told).toEqual(["a prize for 0", "a barrel", "hum Stop"])
    views = 0
    const clips = await hit({ barrel: () => Audio.Sound.add("Hum", { clip: views++ === 0 ? hum : jingle, loop: true }) }, missed)
    expect(clips.told).toHaveLength(4)
    expect(clips.told).toEqual(expect.arrayContaining(["a prize for 0", "a barrel", "hum Stop", "jingle Start"]))
  })
})

describe("a page that leaves before it knows", () => {
  const leaving = (inside: boolean, barrel: NonNullable<Views["barrel"]> = humming, rival = missed) => {
    const here = { now: true }
    return hit({ barrel }, rival, {
      each: tick => { here.now = tick < 2 },
      page: (follow, match) => Effect.gen(function*() {
        const around = inside ? undefined : yield* match
        const phase = yield* Mode.make<{ Match: void; Menu: void }>()("Phase", "Match", () => ({
          Match: around ? follow(around) : Effect.flatMap(match, follow), Menu: Effect.void
        }) as never)
        yield* Node.process(Effect.suspend(() => here.now ? Effect.void : phase.go("Menu")))
      })
    })
  }
  it.each([["the match", true], ["what follows it", false]])("does not hear %s any longer", async (_, inside) => {
    const { after } = await leaving(inside)
    expect(after.map(({ what }) => what)).toEqual(["a prize for 0", "hum Stop"])
    // At the latest with the next tick.
    expect(after[1]!.at).toBeLessThanOrEqual(3)
  })
  it.each([["the match", true], ["what follows it", false]])("does not hear the last word of %s either", async (_, inside) => {
    const { after } = await leaving(inside, barrel => Audio.cue(barrel.broken.confirmed, sound("crack")), Input.neutral)
    expect(after.map(({ what }) => what)).toEqual(["a prize for 0"])
  })
  it("does not hear a match whose link is lost", async () => {
    const { after } = await hit({ barrel: humming }, missed, { drops: 1, each: () => {} })
    expect(after.map(({ what }) => what)).toEqual(["a prize for 0", "hum Stop"])
  })
})

it("is heard and gone in the tick in which it is seen, when the match is at this machine", async () => {
  const said: string[] = [], held = { now: false }
  class Lamp extends Node.Service<Lamp>()("Lamp", { make: Effect.succeed({ size: 1 }) }) {}
  class Room extends Node.Service<Room>()("Room", {
    make: Effect.gen(function*() {
      const lamps = yield* Node.group("Lamps", Lamp)
      yield* lamps.spawn()
      yield* Node.after("500 millis", lamps.free())
    })
  }) {}
  class LampView extends Node.Service<LampView>()("LampView", {
    make: (_: Node.Observed<typeof Lamp>) => Effect.gen(function*() {
      yield* Node.process(Effect.sync(() => { held.now = true }))
      yield* humming()
    }) as Effect.Effect<void, never, Audio.Mixer>
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Node.follow(Lamp, LampView, { in: yield* Session.add("Room", Node.simulation(Room)) })
    }) as Effect.Effect<void, never, Audio.Mixer>
  }) {}
  await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    for (let i = 0; i < 40; i++) {
      held.now = false
      const before = said.length
      yield* story.tick()
      if (said.length > before) said.push(held.now ? "seen" : "not seen")
    }
  }).pipe(Effect.scoped, Effect.provide(Audio.silent({ trace: ({ _tag }) => void said.push(_tag) }))) as Effect.Effect<void>)
  // A view goes at the end of the tick in which its node is gone.
  expect(said.slice(0, 4)).toEqual(["Start", "seen", "Stop", "not seen"])
})

describe("what a view asks of a bus", () => {
  const music = Audio.bus("music"), quiet = () => Audio.mix(music, { gain: 0.5, fade: "100 millis" })
  const gains = (traces: readonly Audio.Trace[]) => traces.flatMap(it => it._tag === "Bus" ? [it.gain] : [])
  /** When a bus was told something, counted from the hit, beside when the page saw something. */
  const timed = async (views: Views) => {
    const all: (readonly [number, number])[] = []
    let now = 0
    const { after, traces } = await hit(views, Input.neutral, {
      each: at => { now = at },
      page: (follow, match) => Effect.gen(function*() {
        const { driver } = yield* Audio.Mixer, { level } = driver
        Object.assign(driver, { level: (...[bus, to, seconds]: Parameters<typeof level>) => {
          all.push([now, to.gain])
          level(bus, to, seconds)
        } })
        yield* follow(yield* match)
      })
    })
    // Closing the page is one more.
    return { after, all: all.slice(0, gains(traces).length) }
  }

  it("lasts until every machine agrees that its node is gone, also when that view goes on with its ending", async () => {
    for (const ending of [Effect.void, Node.ending(Effect.never)]) {
      const { after, all } = await timed({ barrel: () => Effect.andThen(ending, quiet()) })
      expect(all.map(([, gain]) => gain)).toEqual([0.5, 1])
      expect(all[1]![0] - after[0]!.at).toBeGreaterThanOrEqual(3)
    }
  })

  it("begins when every machine agrees that the node came, and not when it is seen", async () => {
    const { after, all } = await timed({ prize: quiet })
    expect(all.map(([, gain]) => gain)).toEqual([0.5])
    expect(all[0]![0] - after[0]!.at).toBeGreaterThanOrEqual(3)
    expect(gains((await hit({ prize: quiet }, missed)).traces)).toEqual([])
  })

  it("is not touched by a wrong end, and the new view changes it from there", async () => {
    const both = () => Effect.andThen(quiet(), Audio.mix(music, { gain: 0.8 }))
    const { told, traces } = await hit({ barrel: both }, missed)
    expect(told).toEqual(["a prize for 0", "a barrel"])
    // Each of the two is the one that it was.
    expect(gains(traces)).toEqual([0.5, 0.4])
    let views = 0
    const other = await hit({ barrel: () => Audio.mix(music, { gain: views++ ? 0.25 : 0.5 }) }, missed)
    expect(gains(other.traces)).toEqual([0.5, 0.25])
  })

  it("has the gain that every machine agrees on", async () => {
    // The hit never was, and the knock of the rival came with the shield.
    const both = { ...missed, actions: { ...missed.actions, ...pressing(Pad.Knock).actions } }
    const { traces } = await hit({ barrel: barrel => Audio.mix(music, { gain: Effect.map(barrel.dents, dents => 1 / (1 + dents)) }) }, both)
    expect(gains(traces)).toEqual([0.5])
  })
})

describe("layers of a view that are in step", () => {
  const layers = () => Effect.gen(function*() {
    yield* Audio.inStep()
    for (const name of ["calm", "chase"]) yield* Audio.Sound.add(name, { clip: sound(name), loop: true })
  })
  const starts = (traces: readonly Audio.Trace[]) => traces.flatMap(it => it._tag === "Start" ? [{ name: nameOf(it.url), at: it.at, offset: it.offset }] : [])

  it("go on together through a wrong end, and one that comes later joins them", async () => {
    const { told, traces } = await hit({
      barrel: () => Effect.gen(function*() {
        yield* layers()
        const phase = yield* Mode.make<{ Alone: void; Boss: void }>()("Phase", "Alone", () => ({
          Alone: Effect.void, Boss: Audio.Sound.add("Drums", { clip: sound("drums"), loop: true })
        }))
        yield* Node.after("150 millis", phase.go("Boss"))
      })
    }, missed)
    expect(told.slice(0, 2)).toEqual(["a prize for 0", "a barrel"])
    expect(told.filter(it => it.startsWith("calm") || it.startsWith("chase"))).toEqual([])
    const [calm, chase, ...drums] = starts(traces)
    expect(chase).toMatchObject({ at: calm!.at, offset: 0 })
    expect(drums.length).toBeGreaterThan(0)
    for (const { at, offset } of drums) expect(offset).toBeCloseTo((at - calm!.at) % 1, 5)
  })

  it("follow the page's own clock when that keeps them in step, and leave it when their node is gone", async () => {
    const beside = (it: Effect.Effect<unknown, never, any>, rival: Input.Frame) => hit({ barrel: () => it }, rival, {
      page: (follow, match) => Effect.gen(function*() {
        yield* Audio.inStep()
        yield* Audio.Sound.add("Base", { clip: sound("base"), loop: true })
        yield* follow(yield* match)
      })
    })
    const layer = Audio.Sound.add("Lead", { clip: sound("lead"), loop: true })
    const wrong = await beside(layer, missed)
    expect(wrong.told).toEqual(["a prize for 0", "a barrel"])
    const [base, lead] = starts(wrong.traces)
    expect(lead!.offset).toBeCloseTo((lead!.at - base!.at) % 1, 5)
    expect((await beside(layer, Input.neutral)).told).toEqual(["a prize for 0", "lead Stop"])
  })
})

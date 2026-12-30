/** Nodes that emit particles: where these are born, how they stay behind, and how their node ends. */
import { Effect, Layer } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser, Draw2D, type Renderer } from "arcadekit/browser"
import { Mat3, Quat, type Vec2, Vec3 } from "arcadekit/math"
import type { Particles, Particles3D } from "arcadekit/particles"
import { Draw3D, Three } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"

interface Spot { readonly x: number; readonly y: number; readonly size: number; readonly alpha: number }
type Shape = { readonly key: string } & (
  | { readonly at: Mat3.Mat3; readonly inside: readonly Shape[] }
  | { readonly quads: Draw2D.Quads }
  | { readonly name: string }
)
/** A renderer that keeps what it is told, and shows every particle where it is in the end. */
const paper = Layer.succeed(Draw2D.Renderer2D, {
  open: () => Effect.die("no page"),
  draw: {
    quads: (key: string, quads: Draw2D.Quads): Shape => ({ key, quads }), circle: (key: string): Shape => ({ key, name: "circle" }),
    transform: (key: string, at: Mat3.Mat3, inside: readonly Shape[]): Shape => ({ key, at, inside }),
    clip: (key: string, _: unknown, inside: readonly Shape[]): Shape => ({ key, at: Mat3.identity, inside })
  } as never,
  stage: {
    space: Node2D.space,
    place: (key: string, { x, y, angle }: Node2D.Pose, inside: readonly Shape[]): Shape => ({ key, at: Mat3.compose({ x, y }, angle), inside }),
    camera: (_: string, __: unknown, ___: unknown, nodes: readonly Shape[]) => nodes,
    layer: (key: string, inside: readonly Shape[]): Shape => ({ key: `over ${key}`, at: Mat3.identity, inside })
  } as Renderer.Stage<any, Node2D.Pose>
})
const flat = (nodes: readonly Shape[], above: Mat3.Mat3 = Mat3.identity): readonly (readonly [string, readonly Spot[]])[] =>
  nodes.flatMap(node => {
    if ("inside" in node) return flat(node.inside, Mat3.multiply(above, node.at))
    if (!("quads" in node)) return [[node.name, []] as const]
    const { count, write } = node.quads
    return [["particles", Array.from({ length: count }, (_, i) => {
      const row = {} as Particles.Quad
      write(row, i)
      return { ...Mat3.transformPoint(above, { x: row.x + row.width / 2, y: row.y + row.height / 2 }), size: row.width, alpha: row.alpha }
    })] as const]
  })
const size = [200, 200] as const
const still = { capacity: 50, lifetime: [10, 10], speed: [0, 0], size: [2, 2] } as const
const near = (...of: readonly (readonly [x: number, y: number])[]) =>
  of.map(([x, y]) => expect.objectContaining({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) }))

/** Mount a page, and give all particles on it that can be seen, where they are drawn. */
const inPage = (page: any, test: (story: Story.Local<any>, seen: (alpha?: number) => readonly Spot[], shapes: () => readonly string[]) =>
  Effect.Effect<void, any, any>, options: any = {}) =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const view = Browser.surface(page, { size }) as any
    const story = yield* Story.run(view, options) as unknown as Effect.Effect<Story.Local<any>>
    const all = (alpha = 1) => flat(story.paint(view, { alpha }) as readonly Shape[])
    yield* test(story, alpha => all(alpha).flatMap(([, spots]) => spots).filter(({ size }) => size > 0), () => all().map(([name]) => name))
  })).pipe(Effect.provide(paper)) as Effect.Effect<void>)

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0, angle: Math.PI / 2 }), crashed = yield* Node.signal()
    yield* Node.process(place.update(at => ({ ...at, x: at.x + 10 })))
    yield* Node.after("50 millis", crashed.emit())
    yield* Node.after("100 millis", Node.free)
    return { crashed }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const karts = yield* Node.group("Karts", Kart)
    yield* karts.spawn()
  })
}) {}
/** A page with that kart in it, whose view is given. */
const following = (view: any) => class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Node.follow(Kart, view, { in: yield* Session.add("Match", Node.simulation(Track)) })
  }) as () => Effect.Effect<void, never, never>
}) {}

describe("particles of a node", () => {
  it("are born where the game has it, and stay there while it goes on", () => {
    class Exhaust extends Node.Service<Exhaust>()("Exhaust", {
      make: Effect.fnUntraced(function*() {
        // Behind a kart that looks down the page is up from it.
        yield* Node2D.place({ x: -5, y: 0 })
        yield* Draw2D.Particles.add("Smoke", { ...still, rate: 1 })
      })
    }) {}
    class KartView extends Node.Service<KartView>()("KartView", { make: (_: Node.Observed<typeof Kart>) => Exhaust.add("Exhaust") }) {}
    return inPage(following(KartView), (story, seen) => Effect.gen(function*() {
      yield* story.tick(3)
      expect(seen()).toEqual(near([10, -5], [20, -5], [30, -5]))
      // The last one is born at the end of this way, and the others do not go along with the kart.
      expect(seen(0.5)).toEqual(near([10, -5], [20, -5]))
    }))
  })

  it("leave in the direction of the node, and a burst from a place beside it", () => {
    class KartView extends Node.Service<KartView>()("KartView", {
      make: Effect.fnUntraced(function*(kart: Node.Observed<typeof Kart>) {
        const sparks = yield* Draw2D.Particles.add("Sparks", { ...still, speed: [4, 4], spread: 0, direction: 0 })
        yield* Node.connect(kart.crashed, () => Effect.andThen(sparks.burst(1), sparks.burst(1, { x: 3, y: 0, angle: Math.PI / 2 })))
      })
    }) {}
    return inPage(following(KartView), (story, seen) => Effect.gen(function*() {
      yield* story.tick(2)
      expect(seen()).toEqual([])
      yield* story.tick(1)
      // It has just crashed at 30, so on the way there none can be seen.
      expect(seen(0.5)).toEqual([])
      expect(seen()).toEqual(near([30, 0], [30, 3]))
      yield* story.tick(1)
      expect(seen(0)).toEqual(near([30, 0], [30, 3]))
      expect(seen()).toEqual(near([30, 4], [26, 3]))
    }))
  })

  it("leave a scaled node the way that it is drawn, and keep their size and speed", async () => {
    const flown = async (scale: Vec2.Vec2, direction: number, angle = 0) => {
      class Hero extends Node.Service<Hero>()("Hero", {
        make: Effect.fnUntraced(function*() {
          yield* Node2D.place({ x: 100, y: 100 })
          yield* Draw2D.item({ scale })
          const look = { ...still, speed: [30, 30], spread: 0, direction } as const, first = Effect.map(Node.tick, tick => tick === 1 ? 1 : 0)
          const sparks = yield* Draw2D.Particles.add("Sparks", look)
          yield* sparks.burst(1, { x: 10, y: 0, angle })
          yield* Draw2D.Particles.add("Flow", { ...look, rate: first })
        })
      }) {}
      let found: readonly Spot[] = []
      await inPage(Hero, (story, seen) => Effect.gen(function*() {
        yield* story.tick(3)
        found = seen()
      }))
      return found.map(({ x, y, size }) => [x, y, size].map(Math.round))
    }
    const up = -Math.PI / 2, right = 0
    expect(await flown({ x: 1, y: 1 }, up)).toEqual([[110, 40, 2], [100, 40, 2]])
    // What goes up still does when left and right change places.
    expect(await flown({ x: -2, y: 1 }, up)).toEqual([[80, 40, 2], [100, 40, 2]])
    expect(await flown({ x: -2, y: 1 }, right)).toEqual([[20, 100, 2], [40, 100, 2]])
    expect(await flown({ x: 1, y: -1 }, up)).toEqual([[110, 160, 2], [100, 160, 2]])
    // The turn of a burst comes before the mirror.
    expect(await flown({ x: -1, y: 1 }, up, Math.PI / 2)).toEqual([[30, 100, 2], [100, 40, 2]])
    // One whose way has no length any more goes on as it would without the scale.
    expect(await flown({ x: 0, y: 0 }, right)).toEqual([[160, 100, 2], [160, 100, 2]])
    expect(await flown({ x: 1, y: 0 }, up)).toEqual([[110, 40, 2], [100, 40, 2]])
  })

  it("flow at a rate that is asked for on each tick, and can be hidden while they go on", () => {
    let rate = 0, visible = true
    class Fire extends Node.Service<Fire>()("Fire", {
      make: Effect.fnUntraced(function*() {
        const flames = yield* Draw2D.Particles.add("Flames", {
          ...still, rate: Effect.sync(() => rate), visible: Effect.sync(() => visible), lifetime: [3, 3]
        })
        return { count: flames.count }
      })
    }) {}
    return inPage(Fire, (story, seen) => Effect.gen(function*() {
      yield* story.tick(5)
      expect(seen()).toHaveLength(0)
      rate = 2
      yield* story.tick(2)
      expect(seen()).toHaveLength(4)
      visible = false
      expect(seen()).toHaveLength(0)
      rate = 0
      yield* story.tick(2)
      expect(yield* story.look(Fire, fire => fire.count)).toBe(2)
      visible = true
      expect(seen()).toHaveLength(2)
    }))
  })

  it("show nothing while their picture is loading", () => {
    let image: CanvasImageSource | undefined
    class Fire extends Node.Service<Fire>()("Fire", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.Particles.add("Flames", { ...still, rate: 1, image: Effect.sync(() => image) })
      })
    }) {}
    return inPage(Fire, (story, seen, shapes) => Effect.gen(function*() {
      yield* story.tick(3)
      expect(shapes()).toEqual([])
      image = {} as ImageBitmap
      expect(seen()).toHaveLength(3)
    }))
  })

  it("keep their place among what the others draw, also in a layer and where the node is nowhere for a while", () => {
    let there = true
    class Lamp extends Node.Service<Lamp>()("Lamp", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.bind(Effect.map(Node.tick, tick => there ? { x: tick, y: 0 } : undefined))
        yield* Draw2D.Circle.add("Below", { x: 0, y: 0, radius: 1, fill: "red" })
        yield* Draw2D.Particles.add("Dust", { ...still, rate: 1 })
        yield* Draw2D.Circle.add("Above", { x: 0, y: 0, radius: 1, fill: "red" })
      })
    }) {}
    class Hud extends Node.Service<Hud>()("Hud", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.layer
        yield* Lamp.add("Lamp")
      })
    }) {}
    class Room extends Node.Service<Room>()("Room", {
      make: Effect.fnUntraced(function*() {
        const place = yield* Node2D.place({ x: 100, y: 100 })
        yield* Node.process(place.update(at => ({ ...at, y: at.y + 1 })))
        yield* Hud.add("Hud")
      })
    }) {}
    return inPage(Room, (story, seen, shapes) => Effect.gen(function*() {
      yield* story.tick(2)
      expect(shapes()).toEqual(["circle", "particles", "circle"])
      // Nothing carries a layer.
      expect(seen()).toEqual(near([1, 0], [2, 0]))
      there = false
      yield* story.tick(2)
      expect(shapes()).toEqual([])
      there = true
      yield* story.tick(1)
      expect(seen()).toEqual(near([1, 0], [2, 0], [5, 0]))
    }))
  })

  it("are where they were on a surface that shows only a part of the page", () => {
    class Torch extends Node.Service<Torch>()("Torch", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.Particles.add("Smoke", { ...still, rate: 1 })
      })
    }) {}
    class Hand extends Node.Service<Hand>()("Hand", {
      make: Effect.fnUntraced(function*() {
        const place = yield* Node2D.place({ x: 0, y: 7 })
        yield* Node.process(place.update(at => ({ ...at, x: at.x + 10 })))
        yield* Torch.add("Torch")
      })
    }) {}
    const Part = Browser.surface(Torch, { size })
    return inPage(Hand, (story, seen) => Effect.gen(function*() {
      yield* story.tick(3)
      expect(seen()).toEqual(near([10, 7], [20, 7], [30, 7]))
      // Seen from the torch, which is at 30 now.
      expect(flat(story.paint(Part as never) as never)[0]![1]).toEqual(near([-20, 0], [-10, 0], [0, 0]))
    }))
  })

  it("know their place on a surface that shows a part of what is scaled", async () => {
    const wide = Draw2D.item({ scale: { x: 2, y: 1 } }), high = Draw2D.item({ scale: { x: 1, y: 2 } })
    const smoke = Draw2D.Particles.add("Smoke", { ...still, rate: 1 })
    for (const [around, own, inside, x, before] of [
      [Effect.void, high, smoke, 45, -5], [wide, Effect.void, smoke, 50, 0], [wide, high, smoke, 50, 0],
      [wide, high, UI.Scroll.add("List", { label: "List" }, smoke), 50, 0]
    ] as const) {
      class Torch extends Node.Service<Torch>()("Torch", {
        make: () => Effect.all([Node2D.place({ x: 5, y: 0 }), own, inside], { discard: true })
      }) {}
      class Hand extends Node.Service<Hand>()("Hand", {
        make: Effect.fnUntraced(function*() {
          const place = yield* Node2D.place({ x: 20, y: 7 })
          yield* Node.process(place.update(at => ({ ...at, x: at.x + 10 })))
          yield* Effect.andThen(around, Torch.add("Torch"))
        })
      }) {}
      const Part = Browser.surface(Torch, { size })
      await inPage(Hand, (story, seen) => Effect.gen(function*() {
        yield* story.tick(2)
        expect(seen()).toEqual(near([x - 10, 7], [x, 7]))
        // The one from before is ten away on the page, which is half as many units of a torch that is drawn twice as wide.
        expect(flat(story.paint(Part as never) as never).flatMap(([, spots]) => spots)).toEqual(near([before, 0], [5, 0]))
      }))
    }
  })

  it("keep their node until the last of them is gone, when it drains them at its end", () => {
    let left: Effect.Effect<number> | undefined
    class KartView extends Node.Service<KartView>()("KartView", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Kart>) {
        const smoke = yield* Draw2D.Particles.add("Smoke", { ...still, rate: 1 })
        left = smoke.count
        yield* Node.ending(Effect.andThen(smoke.burst(5), smoke.drain))
      })
    }) {}
    return inPage(following(KartView), (story, seen) => Effect.gen(function*() {
      const counts: number[] = []
      const go = (ticks: number) => Effect.gen(function*() {
        for (let i = 0; i < ticks; i++) {
          yield* story.tick()
          counts.push(seen().length)
          // What a node plays at its end runs in a fiber of its own.
          yield* Effect.sleep("2 millis")
        }
      })
      yield* go(20)
      // One on each of its six ticks, five at its end, and then each goes when its time is up.
      expect(counts).toEqual([1, 2, 3, 4, 5, 6, 11, 11, 11, 11, 10, 9, 8, 7, 6, 5, 0, 0, 0, 0])
      expect(yield* left!).toBe(0)
      expect(yield* story.look(KartView, () => true)).toBeUndefined()
    }))
  })

  it("can be waited for by a node that then ends itself, also when there are none", () => {
    class Blast extends Node.Service<Blast>()("Blast", {
      make: Effect.fnUntraced(function*({ amount }: { readonly amount: number }) {
        const sparks = yield* Draw2D.Particles.add("Sparks", { ...still, rate: 1 })
        if (amount > 0) yield* sparks.burst(amount)
        yield* Node.fork(Effect.andThen(sparks.drain, Node.free))
      })
    }) {}
    class Sky extends Node.Service<Sky>()("Sky", {
      make: Effect.fnUntraced(function*() {
        const blasts = yield* Node.group("Blasts", Blast)
        yield* blasts.spawn({ amount: 3 })
        yield* blasts.spawn({ amount: 0 })
        return { blasts: Effect.map(blasts.all, all => all.length) }
      })
    }) {}
    return inPage(Sky, (story, seen) => Effect.gen(function*() {
      yield* Effect.promise(() => vi.waitFor(() => expect(Effect.runSync(story.look(Sky, sky => sky.blasts))).toBe(1)))
      yield* story.tick(3)
      expect(seen()).toHaveLength(3)
      yield* story.tick(8)
      yield* Effect.promise(() => vi.waitFor(() => expect(Effect.runSync(story.look(Sky, sky => sky.blasts))).toBe(0)))
    }))
  })

  it("emit only bursts once their node has drained them, for as long as it stays", () => {
    const over = vi.fn()
    let more: Effect.Effect<void> | undefined
    class Fire extends Node.Service<Fire>()("Fire", {
      make: Effect.fnUntraced(function*() {
        const flames = yield* Draw2D.Particles.add("Flames", { ...still, lifetime: [2, 2], rate: 1 })
        yield* flames.burst(1)
        yield* Node.fork(Effect.andThen(flames.drain, Effect.sync(over)))
        more = flames.burst(3)
      })
    }) {}
    return inPage(Fire, (story, seen) => Effect.gen(function*() {
      yield* story.tick(3)
      yield* Effect.promise(() => vi.waitFor(() => expect(over).toHaveBeenCalledOnce()))
      yield* story.tick(3)
      expect(seen()).toHaveLength(0)
      yield* more!
      yield* story.tick(1)
      expect(seen()).toHaveLength(3)
    }))
  })

  it("cannot be emitted while the page is drawn", () => {
    class Fire extends Node.Service<Fire>()("Fire", {
      make: Effect.fnUntraced(function*() {
        const flames = yield* Draw2D.Particles.add("Flames", still)
        yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, fill: "red", radius: Effect.as(flames.burst(1), 1) })
      })
    }) {}
    return inPage(Fire, (story, seen) => Effect.gen(function*() {
      yield* story.tick(1)
      expect(() => seen()).toThrow("Only the game's own handlers can change it")
    }))
  })
})

it("goes on emitting when a rollback brings back the node of the game", () => {
  const Pad = Input.actions("Range", { Fire: Input.button(), Save: Input.button() })
  const PadKeys = Input.bind(Pad, { Fire: [Input.key("KeyF")], Save: [Input.key("KeyS")] })
  class Fuse extends Node.Service<Fuse>()("Fuse", { make: () => Effect.succeed({ lit: true }) }) {}
  class Range extends Node.Service<Range>()("Range", {
    make: Effect.fnUntraced(function*() {
      const fuses = yield* Node.group("Fuses", Fuse), safe = yield* Node.state(false)
      yield* fuses.spawn()
      yield* Node.connect(Player.anyone.pressed(Pad.Save), () => safe.set(true))
      yield* Node.connect(Player.anyone.pressed(Pad.Fire), Effect.fnUntraced(function*() {
        if (!(yield* safe.get)) yield* fuses.free()
      }))
    })
  }) {}
  const match = many(Node.simulation(Range, { input: [Pad] }), { room: "room", seats: 2 })
  class FuseView extends Node.Service<FuseView>()("FuseView", {
    make: Effect.fnUntraced(function*(_: Node.Observed<typeof Fuse>) {
      const smoke = yield* Draw2D.Particles.add("Smoke", { ...still, capacity: 500, lifetime: [400, 400], rate: 1 })
      yield* Node.ending(smoke.drain)
      return { count: smoke.count, leaving: Node.leaving }
    })
  }) {}
  class Lobby extends Node.Service<Lobby>()("Lobby", {
    make: Effect.fnUntraced(function*() {
      yield* Node.follow(Fuse, FuseView, { in: yield* Session.add("Arena", match.game, { at: Session.room("room") }) })
    })
  }) {}
  const page = Effect.provide(Story.run(Browser.surface(Lobby, { size })).pipe(Effect.provide(Input.layer(PadKeys))), paper)
  return inRoom(match as any, page as any, ({ story, beat }) => Effect.gen(function*() {
    const seen: { readonly count: number; readonly leaving: boolean }[] = []
    yield* story.hold(0, Pad.Fire, true)
    for (let i = 0; i < 15; i++) {
      yield* story.tick()
      seen.push((yield* story.look(FuseView, ({ count, leaving }) => Effect.all({ count, leaving })))!)
      // The rival had saved it before, which the page hears a little later.
      yield* beat(1, i === 0 ? pressing(Pad.Save) : Input.neutral)
    }
    const grew = seen.slice(1).map(({ count }, i) => count - seen[i]!.count), gone = seen.filter(({ leaving }) => leaving).length
    expect(gone).toBeGreaterThan(1)
    expect(seen.at(-1)!.leaving).toBe(false)
    // One a tick, but for those in which it had no more to emit.
    expect(grew.slice(-5)).toEqual([1, 1, 1, 1, 1])
    expect(grew.filter(n => n === 0).length).toBeGreaterThan(0)
    expect(grew.filter(n => n === 0).length).toBeLessThanOrEqual(gone)
  }))
})

it("are born in space where the node is and how it is turned, and stay there", () => {
  class Flame extends Node.Service<Flame>()("Flame", {
    make: Effect.fnUntraced(function*() {
      const place = yield* Node3D.place({ x: 0, y: 2, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2) })
      yield* Node.process(place.update(at => ({ ...at, z: at.z - 1 })))
      yield* Draw3D.Particles.add("Sparks", { ...still, speed: [3, 3], spread: 0, rate: 1, blend: "add" })
    })
  }) {}
  const view = Browser.surface(Flame, { size })
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(view)
    yield* story.tick(3)
    const [place] = story.paint(view, { alpha: 0.5 }) as unknown as readonly Extract<Three.Node, { _tag: "Group" }>[]
    const back = place!.children[0] as Extract<Three.Node, { _tag: "Group" }>
    const [sparks] = back.children as readonly Extract<Three.Node, { _tag: "Billboards" }>[]
    expect(sparks).toMatchObject({ _tag: "Billboards", count: 3, props: { blend: "add" } })
    const pose = ({ props: { position: p, quaternion: q } }: typeof back): Node3D.Pose =>
      ({ x: p![0], y: p![1], z: p![2], rotation: Quat.make(q![0], q![1], q![2], q![3]) })
    const whole = Node3D.compose(pose(place!), pose(back))
    const spots = [0, 1, 2].map(i => {
      const row = {} as Particles3D.Billboard
      sparks!.write(row, i)
      const { x, y, z } = Node3D.compose(whole, { x: row.x, y: row.y, z: row.z })
      return [x, y, z, row.size]
    })
    // Up from it is to the left. The first was born two ticks ago, and the last one is not there yet.
    expect(spots).toEqual([[-4.5, 2, -1, 2], [-1.5, 2, -2, 2], [0, 2, -3, 0]].map(spot => spot.map(n => expect.closeTo(n, 6))))
  })).pipe(Effect.provide(Three.layer)))
})

it("goes at the time scale of its page, and stands still at 0", () => {
  class Dust extends Node.Service<Dust>()("Dust", {
    make: Effect.gen(function*() {
      const dust = yield* Draw2D.Particles.make({ capacity: 5, lifetime: [40, 40], speed: [10, 10], spread: 0, direction: 0, size: [2, 2], opacity: [1, 1] })
      yield* Node.after("1 millis", dust.burst(1))
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const half = Effect.map(Node.tick, tick => tick <= 2 ? 1 : tick <= 4 ? 0.5 : tick <= 6 ? 0 : 2)
      yield* Node.box("Slow", Node.timeScale(half), Dust.add("Dust"))
    })
  }) {}
  return inPage(Page, (story, seen) => Effect.gen(function*() {
    const all: number[][] = []
    for (let i = 0; i < 8; i++) {
      yield* story.tick(1)
      all.push([0, .5, 1].map(alpha => seen(alpha)[0]?.x ?? NaN).map(x => +x.toFixed(6)))
    }
    expect(all.slice(1)).toEqual([[0, 5, 10], [10, 12.5, 15], [15, 17.5, 20], [20, 20, 20], [20, 20, 20], [20, 30, 40], [40, 50, 60]])
  }))
})

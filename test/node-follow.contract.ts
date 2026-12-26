/** What the types of nodes that follow a game refuse. Checking the types is the test, as in `nodes.contract.ts`. */
import { Context, Effect, Layer, type Option } from "effect"
import { Node, Node2D, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { MatchScene, Tank, Turret } from "./fixtures/tanks/tanks.ts"

type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const is = <_ extends true>() => {}

declare const tank: Node.Observed<typeof Tank>
is<Is<Effect.Success<typeof tank.health>, number>>()
is<Is<Effect.Success<typeof tank.pose>["x"], number>>()
declare const turret: Node.Observed<typeof Turret>
// @ts-expect-error an Effect without an answer only changes the game
void turret.fire
// @ts-expect-error a page hears a signal of the game and does not emit it
void turret.fired.emit
declare const match: Node.Observed<typeof MatchScene>
is<Is<Effect.Success<typeof match.wrecks>, number>>()
// @ts-expect-error a function could change the game
void match.shoot
// @ts-expect-error the tanks themselves could be told to change
void match.tanks

class Box extends Node.Service<Box>()("Box", {
  make: Effect.fnUntraced(function*() {
    const open = yield* Node.state(false), knocked = yield* Node.signal<number>()
    const owner = yield* Node.state<Option.Option<string>>(null as never)
    const player = yield* Node.state<Player.Id | null>(null)
    return { name: "box", open, knocked, owner: owner.get, player: player.get, self: yield* Node.self }
  })
}) {}
declare const box: Node.Observed<typeof Box>
is<Is<typeof box.name, "box" | string>>()
is<Is<typeof box.owner, Effect.Effect<Option.Option<string>>>>()
is<Is<typeof box.player, Effect.Effect<Player.Id | null>>>()
void box.self.node
void box.open.get
// @ts-expect-error a state can be read and not set
void box.open.set

class BoxView extends Node.Service<BoxView>()("BoxView", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    yield* Node.connect(box.knocked, by => Effect.succeed(by.toFixed()))
    // @ts-expect-error the signal brings a number
    yield* Node.connect(box.knocked, (by: string) => Effect.succeed(by))
    yield* Node.connect(box.knocked.confirmed, by => Effect.succeed(by.toFixed()))
    yield* Node.frame(seconds => Effect.succeed(seconds.toFixed()))
    yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red", visible: box.open.get })
    // @ts-expect-error a radius is a number
    yield* Draw2D.Circle.add("Wrong", { x: 0, y: 0, radius: box.open.get, fill: "red" })
  })
}) {}
class Fumes extends Node.Service<Fumes>()("Fumes", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    const pool = { capacity: 9, lifetime: [1, 2], speed: [0, 1], size: [1, 0] } as const
    const rate = Effect.map(box.open.get, open => open ? 2 : 0), picture = Effect.succeed<ImageBitmap | undefined>(undefined)
    const smoke = yield* Draw2D.Particles.add("Smoke", { ...pool, rate, image: picture, blend: "add", visible: box.open.get })
    is<Is<typeof smoke.drain, Effect.Effect<void>>>()
    is<Is<typeof smoke.count, Effect.Effect<number>>>()
    yield* Node.connect(box.knocked, by => smoke.burst(by, { x: 1, y: 2 }))
    // @ts-expect-error a place has two numbers
    void smoke.burst(1, { x: 1 })
    // @ts-expect-error the pool has the size it is made with
    yield* Draw2D.Particles.add("Bound", { ...pool, capacity: Effect.succeed(9) })
    // @ts-expect-error a rate is a number
    yield* Draw2D.Particles.add("Wrong", { ...pool, rate: box.open.get })
    // @ts-expect-error there are two ways to blend
    yield* Draw2D.Particles.add("Mixed", { ...pool, blend: "multiply" })
    // @ts-expect-error a speed is needed
    yield* Draw2D.Particles.add("Still", { capacity: 9, lifetime: [1, 2], size: [1, 0] })
  })
}) {}
void Fumes
/** A camera follows its node as each of its props says, fixed or bound. */
class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    const camera = yield* Draw2D.Camera.add("Camera", {
      zoom: 2, bounds: Bounds2.make(Vec2.zero, Vec2.make(9, 9)), deadZone: { x: 1, y: 0 },
      offset: Effect.map(box.open.get, open => ({ x: open ? 1 : -1, y: 0 })),
      smoothing: Effect.map(box.open.get, open => open ? 5 : undefined)
    })
    yield* Node.connect(box.knocked, () => camera.snap)
    const point = camera.screenToWorld({ x: 1, y: 2 })
    is<Is<Effect.Success<typeof point>, Vec2.Vec2 | undefined>>()
    yield* Draw2D.Camera.add("Plain", {})
    yield* Draw2D.Camera.add("Open", { bounds: { min: { x: 0 }, max: { y: 9 } } })
    // @ts-expect-error a side is a number
    yield* Draw2D.Camera.add("Wrong", { bounds: { min: { x: "0" } } })
    // @ts-expect-error an offset has two coordinates
    yield* Draw2D.Camera.add("Half", { offset: { x: 1 } })
    // @ts-expect-error a rate is a number
    yield* Draw2D.Camera.add("Smooth", { smoothing: true })
    // @ts-expect-error the node that adds a camera says where it is
    yield* Draw2D.Camera.add("Placed", { x: 1, y: 2 })
  })
}) {}
void Chase
/** What a view hands to one below it: a value of the moment, wherever it comes from. */
class Tag extends Node.Service<Tag>()("Tag", {
  make: ({ size }: { readonly size: Node.Reading<number> }) =>
    Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: Effect.map(size, size => size / 2), fill: "red" })
}) {}
class TagView extends Node.Service<TagView>()("TagView", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    const count = yield* Node.state(1)
    yield* Tag.add("Own", { size: count.get })
    yield* Tag.add("Moving", { size: Node.between(Effect.map(box.open.get, open => open ? 1 : 0)) })
    yield* Tag.add("Turned", { size: Effect.map(Node2D.pose, ({ angle }) => angle) })
    // @ts-expect-error it is no number
    yield* Tag.add("Wrong", { size: box.open.get })
    // @ts-expect-error a value that never changes is an Effect too here
    yield* Tag.add("Fixed", { size: 3 })
  })
}) {}
is<Is<typeof Node2D.pose, Node.Reading<Node2D.Pose>>>()
void TagView
class PaintedView extends Node.Service<PaintedView>()("PaintedView", {
  make: (_: Node.Observed<typeof Box>) => Canvas.paint(h => h.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" }))
}) {}
class Other extends Node.Service<Other>()("Other", { make: () => Effect.succeed({ other: 1 }) }) {}

const Game = Node.simulation(Box)
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(Game))
    yield* Node.follow(Box, BoxView, { in: match })
    // @ts-expect-error the view is of another node
    yield* Node.follow(Other, BoxView, { in: match })
  })
}) {}
class PaintedPage extends Node.Service<PaintedPage>()("PaintedPage", {
  make: Effect.fnUntraced(function*() {
    yield* Node.follow(Box, PaintedView, { in: yield* Session.add("Match", Session.local(Game)) })
  })
}) {}

// What draws is a service like any other, so a page that forgets it does not compile.
export const pages = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Page, { size: "fill" })), Canvas.layer))),
  // @ts-expect-error nothing draws it
  Effect.runPromise(Effect.scoped(Story.run(Browser.surface(Page, { size: "fill" })))),
  // @ts-expect-error nothing draws it
  Effect.runPromise(Effect.scoped(Browser.run(Browser.surface(Page, { size: "fill" }), document.body)))
]
declare const pixels: Draw2D.Renderer2D["Service"]
// Another renderer that draws shapes draws the shapes, and not what is painted for the canvas.
const elsewhere = Layer.succeed(Draw2D.Renderer2D, pixels)
export const elsewheres = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Page, { size: "fill" })), elsewhere))),
  // @ts-expect-error only the canvas shows what is painted
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(PaintedPage, { size: "fill" })), elsewhere)))
]

class Mixed extends Node.Service<Mixed>()("Mixed", {
  make: Effect.fnUntraced(function*() { yield* Node.frame(() => Effect.void) })
}) {}
// @ts-expect-error a game has no display frames
export const mixed = Session.run(Session.local(Node.simulation(Mixed))).pipe(Effect.runPromise)

/** A view that needs something of the page around it says so, and what is above it provides that. */
class Ink extends Context.Service<Ink, { readonly fill: string }>()("Ink") {}
class InkView extends Node.Service<InkView>()("InkView", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    const { fill } = yield* Ink
    yield* Node2D.bind(Effect.map(box.open.get, open => open ? { x: 1, y: 2 } : undefined))
    // @ts-expect-error a place in the plane has two coordinates
    yield* Node2D.bind(Effect.succeed({ x: 1 }))
    yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill })
  })
}) {}
class Dry extends Node.Service<Dry>()("Dry", {
  make: Effect.fnUntraced(function*() {
    yield* Node.follow(Box, InkView, { in: yield* Session.add("Match", Session.local(Game)) })
  })
}) {}
class Inked extends Node.Service<Inked>()("Inked", {
  make: () => Effect.provideService(Dry.add("Dry"), Ink, { fill: "red" })
}) {}
export const inked = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Inked, { size: "fill" })), Canvas.layer))),
  // @ts-expect-error nobody says which ink
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Dry, { size: "fill" })), Canvas.layer)))
]
class Bound extends Node.Service<Bound>()("Bound", { make: () => Node2D.bind(Effect.succeed({ x: 0, y: 0 })) }) {}
// @ts-expect-error a game keeps where a node is as state, with `place`
export const bound = Session.run(Session.local(Node.simulation(Bound))).pipe(Effect.runPromise)

/** What a page asks about a game, about the place of a node, and about its surface. */
class Asking extends Node.Service<Asking>()("Asking", {
  make: Effect.fnUntraced(function*(box: Node.Observed<typeof Box>) {
    const sure = Node.confirmed(box.open.get), at = Node2D.poseOf(box.self)
    is<Is<Effect.Success<typeof sure>, boolean | undefined>>()
    is<Is<Effect.Success<typeof at>, Node2D.Pose | undefined>>()
    is<Is<Effect.Success<typeof Browser.screen>["cost"], number>>()
    // @ts-expect-error a place can be nowhere, so say what to draw then
    yield* Node2D.bind(Effect.map(at, ({ x, y }) => ({ x, y })))
    return { there: box.open.get }
  })
}) {}
const shown = Browser.game(Game, Asking, { size: "fill" })
export const played = [
  Effect.runPromise(Effect.scoped(Browser.run(shown, document.body))),
  // @ts-expect-error a surface has a size
  Browser.game(Game, Asking, {}),
  // @ts-expect-error the view is of another node
  Browser.game(Node.simulation(Other), Asking, { size: "fill" }),
  // @ts-expect-error nothing draws it
  Effect.runPromise(Effect.scoped(Browser.run(Browser.game(Game, BoxView, { size: "fill" }), document.body))),
  Effect.runPromise(Effect.scoped(Effect.provide(Browser.run(Browser.game(Game, BoxView, { size: "fill" }), document.body), Canvas.layer)))
]
class Begins extends Node.Service<Begins>()("Begins", { make: () => Effect.succeed({ ready: Effect.succeed(true), name: "x" }) }) {}
export const begins = [
  Browser.surface(Begins, { size: "fill", until: page => page.ready }),
  // @ts-expect-error it says yes or no
  Browser.surface(Begins, { size: "fill", until: page => page.name })
]

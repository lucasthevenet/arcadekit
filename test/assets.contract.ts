import { Effect, Schema, type Scope } from "effect"
import { Scene, Session, Tick } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, BrowserHost, Canvas, Screen } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Art, Course, GarageLogic, SprintLogic } from "../examples/assets/assets.ts"
import { Race } from "../examples/race/race.ts"
import { Lobby, WindRelay } from "../examples/relay/relay.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false

/**
 * Preparation belongs to the scene API this phase replaces, and the example no longer has a scene with it, so these
 * checks keep one of their own until phase 6 deletes them with the API.
 */
const Sprint = Scene.define({
  name: "Prepared", clock: Tick.fixed(60),
  prepared: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
}).logic({
  init: $ => ({ x: $.prepared.course.start }),
  step: $ => $.evolve({ x: x => Math.min($.prepared.course.finish, x + $.prepared.course.speed) })
})
const Circuit = Sprint.pipe(Scene.withPreparation(Scene.prepare(Sprint, Effect.gen(function*() {
  return { course: yield* Asset.acquire(Art.course) }
}))))

const acquire = Asset.acquire(Art.course)
const batch = Asset.load(Art)
const open = Session.open(Circuit, {})
const lobby = Canvas.scene(Lobby).withAssets({ hero: Art.car }).make({
  view(h) {
    // @ts-expect-error undeclared asset
    void h.assets.course
    return h.image("hero", { image: h.assets.hero, x: 0, y: 0, width: 48, height: 32 })
  }
})
const race = Canvas.scene(Race).make({ view: h => {
  // @ts-expect-error this view has no assets
  void h.assets
  return []
} })
const mounted = BrowserHost.mountEffect(
  Canvas.scene(WindRelay).make({
    size: [400, 100], view: (h, model) => [
      h.rect("sky", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#fff" }),
      model._tag === "Lobby" ? h.children.lobby(lobby) : null,
      h.children.race(race)
    ]
  }),
  {}, document.createElement("canvas")
)
/** The same manifest on a kernel panel: `h.assets` is typed, and `Asset.Store` reaches the host that draws it. */
const car = Canvas.scene(SprintLogic).withAssets({ car: Art.car }).make({
  size: [480, 160],
  view(h) {
    // @ts-expect-error undeclared asset
    void h.assets.course
    return h.image("car", { image: h.assets.car, x: 0, y: 0, width: 48, height: 32 })
  }
})
const bare = Canvas.scene(SprintLogic).make({ size: [480, 160], view: h => {
  // @ts-expect-error this panel declared no assets
  void h.assets
  return []
} })
const at = document.createElement("div")
const tree = Screen.run(Screen.scene(GarageLogic).make({ view: h => h.main(h.children.sprint(car)) }), at, {})
// A root whose own logic loads nothing, so the only store in its requirements could come from the panel it draws.
const Shed = Scene.local({ name: "Shed" })
const ShedLogic = Shed.logic({
  children: () => ({
    sprint: Session.local(SprintLogic, { props: { course: { name: "Dry", start: 0, finish: 1, speed: 1 } } })
  })
})
const plain = Screen.run(Screen.scene(ShedLogic).make({ view: h => h.main(h.children.sprint(bare)) }), at, {})

export type Checks = [
  Check<Equal<Effect.Error<typeof tree>, Asset.LoadError>>,
  Check<Asset.Store extends Effect.Services<typeof tree> ? true : false>,
  // A panel that declares no manifest does not drag the store into the host that draws it.
  Check<Asset.Store extends Effect.Services<typeof plain> ? false : true>,
  Check<Equal<Effect.Services<typeof acquire>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof acquire>, Asset.LoadError>>,
  Check<Equal<Effect.Success<typeof acquire>["speed"], number>>,
  Check<Equal<Effect.Success<typeof batch>["car"], Asset.Texture>>,
  Check<Equal<keyof Effect.Success<typeof batch>, "course" | "car">>,
  Check<Equal<Effect.Error<typeof open>, Asset.LoadError>>,
  Check<Equal<Effect.Services<typeof open>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Services<typeof mounted>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof mounted>, BrowserHost.CanvasUnavailable | Asset.LoadError>>
]

declare const assets: Effect.Success<typeof batch>
const fixture = { prepared: { course: assets.course } }
Sprint.initial({}, fixture)
Story.start(Sprint, {}, fixture)
Canvas.scene(Sprint.pipe(Scene.withPrepared(fixture.prepared))).make({ size: [1, 1], view: () => [] })
Scene.prepare(Sprint, Effect.succeed(fixture.prepared))
Scene.resources(Sprint, state => Effect.succeed(state.prepared.course.name))
// @ts-expect-error runtime asset and prepared scene data differ
Scene.prepare(Sprint, Effect.succeed({ course: assets.car }))
// @ts-expect-error preparation runs before init
Scene.prepare(Sprint, ctx => Effect.succeed(ctx.model))
// @ts-expect-error readonly data
assets.course.speed++
// @ts-expect-error providing an asset ref requires acquisition
Sprint.initial({}, { prepared: { course: Art.course } })
// @ts-expect-error prepared data must be supplied
Sprint.initial({})
// @ts-expect-error a single scene needs a fixture
Canvas.scene(Sprint).make({ size: [1, 1], view: () => [] })
// @ts-expect-error a story needs a fixture
Story.start(Sprint, {})
// @ts-expect-error plain scenes have no prepared data
Lobby.initial({}, fixture)
// @ts-expect-error the caller must provide the store
Effect.runPromise(Effect.scoped(open))
// @ts-expect-error a single asset requires a scope even with the service
Effect.runPromise(acquire.pipe(Effect.provide(Asset.layer())))
// @ts-expect-error direct scene shorthand cannot omit prepared data
Session.start(Sprint, {})
// @ts-expect-error manual openings require prepared data too
Session.open(Sprint, {})
// @ts-expect-error a standalone web host needs the same prepared data as a headless session
BrowserHost.mountEffect(Browser.scene(Sprint).make({ view: h => h.main() }), {}, document.body)

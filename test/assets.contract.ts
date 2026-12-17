import { Effect, type Scope } from "effect"
import { Simulation, Session, Scene } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Art, Circuit, Sprint } from "../examples/assets.ts"
import { Lobby, Relay } from "../examples/relay.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false

const acquire = Asset.acquire(Art.course)
const batch = Asset.load(Art)
const open = Session.open(Circuit, {})
const mounted = BrowserHost.mountEffect(
  Canvas.game(Relay).withAssets({ Lobby: { hero: Art.car } }).make({
    size: [400, 100],
    views: {
      WindRelay: { view: () => [] },
      Lobby: {
        view(h, frame) {
          // @ts-expect-error undeclared asset
          void frame.assets.course
          return h.image("hero", { image: frame.assets.hero, x: 0, y: 0, width: 48, height: 32 })
        }
      },
      Race: { view: (_, f) => {
        // @ts-expect-error this view has no assets
        void f.assets
        return []
      } },
      Pause: { view: () => [] },
      Results: { view: () => [] }
    }
  }),
  {}, document.createElement("canvas")
)
export type Checks = [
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
Canvas.scene(Sprint, fixture)
Simulation.fromScene(Sprint, fixture)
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
Simulation.fromScene(Sprint)
// @ts-expect-error a story needs a fixture
Story.start(Sprint, {})
// @ts-expect-error plain scenes have no prepared data
Lobby.initial({}, fixture)
// @ts-expect-error the caller must provide the store
Effect.runPromise(Effect.scoped(open))
// @ts-expect-error a single asset requires a scope even with the service
Effect.runPromise(acquire.pipe(Effect.provide(Asset.layer())))
// @ts-expect-error only registered scenes may declare assets
Canvas.game(Relay).withAssets({ Sprint: Art })

// @ts-expect-error direct scene shorthand cannot omit prepared data
Session.start(Sprint, {})
// @ts-expect-error manual openings require prepared data too
Session.open(Sprint, {})

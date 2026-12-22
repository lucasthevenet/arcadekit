import { Effect, type Scope } from "effect"
import { Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, type Renderer } from "arcadekit/browser"
import { Art, GarageLogic, SprintLogic } from "../examples/assets/assets.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false

const acquire = Asset.acquire(Art.course)
const batch = Asset.load(Art)
/** `h.assets` is typed by the manifest, and `Asset.Store` reaches the host that draws it. */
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
const tree = Browser.run(Browser.scene(GarageLogic).make({ view: h => h.main(h.children.sprint(car)) }), at, {})
// A root whose own logic loads nothing, so the only store in its requirements could come from the panel it draws.
const Shed = Scene.local({ name: "Shed" })
const ShedLogic = Shed.logic({
  children: () => ({
    sprint: Session.local(SprintLogic, { props: { course: { name: "Dry", start: 0, finish: 1, speed: 1 } } })
  })
})
const plain = Browser.run(Browser.scene(ShedLogic).make({ view: h => h.main(h.children.sprint(bare)) }), at, {})

export type Checks = [
  Check<Equal<Effect.Error<typeof tree>, Asset.LoadError | Renderer.Unavailable>>,
  Check<Asset.Store extends Effect.Services<typeof tree> ? true : false>,
  // A panel that declares no manifest does not drag the store into the host that draws it.
  Check<Asset.Store extends Effect.Services<typeof plain> ? false : true>,
  Check<Equal<Effect.Services<typeof acquire>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof acquire>, Asset.LoadError>>,
  Check<Equal<Effect.Success<typeof acquire>["speed"], number>>,
  Check<Equal<Effect.Success<typeof batch>["car"], Asset.Texture>>,
  Check<Equal<keyof Effect.Success<typeof batch>, "course" | "car">>
]

declare const assets: Effect.Success<typeof batch>
// @ts-expect-error readonly data
assets.course.speed++
// @ts-expect-error a ref is not the loaded data, so a scene that needs the course takes it from the store
Session.local(SprintLogic, { props: { course: Art.course } })
// @ts-expect-error a single asset requires a scope even with the service
Effect.runPromise(acquire.pipe(Effect.provide(Asset.layer())))

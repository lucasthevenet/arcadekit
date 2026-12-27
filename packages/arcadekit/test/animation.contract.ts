import { Effect } from "effect"
import { Message, Node } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Draw2D } from "arcadekit/browser"
import { Draw3D, type Three } from "@arcadekit/three"

const sheet = Animation.sheet({ width: 8, height: 8, columns: 4, rows: 1 })
const Pet = Animation.sprites({
  sheet, initial: "Idle",
  clips: { Idle: { frames: [0, 1] }, Purr: { frames: [2], next: "Idle", markers: { Heart: 1 } } }
})
const Legs = Animation.model({ initial: "Walk", clips: { Walk: { ticks: 60 } } })

class Marker extends Message.make("Marker", { name: Pet.marker, clip: Pet.clip }) {}
new Marker({ name: "Heart", clip: "Purr" })
// @ts-expect-error unknown marker
new Marker({ name: "Spark", clip: "Purr" })
// @ts-expect-error unknown clip
Pet.play(Pet.initial, "Jump")
// @ts-expect-error a clip can only go on with one of these clips
Animation.sprites({ sheet, initial: "Idle", clips: { Idle: { frames: [0], next: "Missing" } } })
// @ts-expect-error the first clip is one of these clips
Animation.model({ initial: "Run", clips: { Walk: { ticks: 60 } } })

export const player = Effect.gen(function*() {
  const body = yield* Animation.add("Body", Pet), legs = yield* Animation.add("Legs", Legs)
  yield* Node.connect(body.markers.Heart, () => body.play("Purr", { restart: true }))
  const ended: Effect.Effect<void, never, any> = Node.connect(body.ended, clip => body.play(clip))
  // @ts-expect-error unknown clip
  yield* body.play("Jump")
  // @ts-expect-error unknown marker
  yield* Node.connect(body.markers.Spark, () => Effect.void)
  // @ts-expect-error only the player tells what passed
  body.markers.Heart.emit()
  // @ts-expect-error these clips have no markers
  void legs.markers.Heart
  return ended
})

export const views = (body: Effect.Effect<Animation.Pose<Animation.SpriteLayer>>, legs: Effect.Effect<Animation.Pose>, model: Three.Model) =>
  Effect.gen(function*() {
    yield* Draw2D.AnimatedSprite.add("Body", { image: undefined, pose: body, x: 0, y: 0, width: 8, height: 8 })
    yield* Draw3D.Model.add("Legs", { model, clips: Node.between(legs, Animation.mix) })
    // @ts-expect-error a clip of a model has no cell of a sheet
    yield* Draw2D.AnimatedSprite.add("Body", { image: undefined, pose: legs, x: 0, y: 0, width: 8, height: 8 })
  })

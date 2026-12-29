import { Effect } from "effect"
import { Node } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Asset } from "arcadekit/assets"
import { Draw2D } from "arcadekit/browser"

const White = Draw2D.shader({
  name: "White", uniforms: { amount: "float" },
  fragment: `vec4 shade(vec2 at) {
    vec4 c = picture(at);
    return vec4(mix(c.rgb, vec3(c.a), amount), c.a);
  }`
})
const Outline = Draw2D.shader({
  name: "Outline", uniforms: { color: "vec3" }, reach: 1,
  fragment: `vec4 shade(vec2 at) {
    float near = max(
      max(picture(at + vec2(1, 0)).a, picture(at - vec2(1, 0)).a),
      max(picture(at + vec2(0, 1)).a, picture(at - vec2(0, 1)).a));
    vec4 c = picture(at);
    return c + vec4(color, 1) * near * (1. - c.a);
  }`
})
const Dissolve = Draw2D.shader({
  name: "Dissolve", uniforms: { gone: "float", ember: "vec3" },
  fragment: `float noise(vec2 cell) { return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453); }
  vec4 shade(vec2 at) {
    // From 0 to 1, for each block of 2 by 2 pixels.
    float left = noise(floor(at / 2.)) - gone * 1.1;
    vec4 c = picture(at);
    return left < 0. ? vec4(0) : left < .1 && gone > 0. ? vec4(ember * c.a, c.a) : c;
  }`
})
const Same = Draw2D.shader({ name: "Same", fragment: "vec4 shade(vec2 at) { return picture(at); }" })

class Slime extends Node.Service<Slime>()("Slime", {
  make: Effect.fnUntraced(function*() {
    const hurt = yield* Node.state(0), gone = yield* Node.state(0), aimed = yield* Node.state(false)
    return { hurt: hurt.get, gone: gone.get, aimed: aimed.get }
  })
}) {}
export class SlimeView extends Node.Service<SlimeView>()("SlimeView", {
  make: Effect.fn(function*(slime: Node.Observed<typeof Slime>) {
    const image = yield* Node.load(Asset.texture("/slimes.png"))
    const shader = Effect.map(
      Effect.all({ hurt: slime.hurt, gone: slime.gone, aimed: slime.aimed }),
      ({ hurt, gone, aimed }) => gone > 0 ? Dissolve({ gone, ember: [1, 0.5, 0.1] })
        : hurt > 0 ? White({ amount: hurt }) : aimed ? Outline({ color: [1, 1, 1] }) : undefined
    )
    yield* Draw2D.Sprite.add("Body", { image, region: [16, 0, 16, 16], x: -16, y: -16, width: 32, height: 32, shader })
  })
}) {}

declare const image: HTMLImageElement
declare const pose: Animation.Pose<Animation.SpriteLayer>
const box = { image, x: 0, y: 0, width: 32, height: 32 }
// It is fixed, bound or left out, on every node with a picture.
Draw2D.Image.add("Image", { ...box, shader: Same() })
Draw2D.Image.add("Image", { ...box, shader: undefined })
Draw2D.Sprite.add("Sprite", { ...box, region: [0, 0, 8, 8], shader: Effect.succeed(White({ amount: 1 })) })
Draw2D.AnimatedSprite.add("Animated", { ...box, pose, shader: Outline({ color: [1, 0, 0] }) })
// @ts-expect-error a shape has no picture
Draw2D.Rect.add("Rect", { x: 0, y: 0, width: 32, height: 32, fill: "red", shader: Same() })
// @ts-expect-error it has no numbers yet
Draw2D.Image.add("Image", { ...box, shader: White })
// @ts-expect-error only a shader makes one
Draw2D.Image.add("Image", { ...box, shader: {} })

// @ts-expect-error it needs its numbers
White()
// @ts-expect-error a wrong name
White({ amonut: 1 })
// @ts-expect-error every number
Dissolve({ gone: 1 })
// @ts-expect-error a color of three
Outline({ color: [1, 0] })
// @ts-expect-error it takes no numbers
Same({ amount: 1 })
// @ts-expect-error a kind that there is not
Draw2D.shader({ name: "Turn", uniforms: { turn: "mat4" }, fragment: "" })
// @ts-expect-error a shader without its text
Draw2D.shader({ name: "None" })

/** A shader can be written once for whoever hands in what it takes. */
export const both = <U extends Draw2D.Uniforms>(options: Draw2D.ShaderOptions<U>): Draw2D.Shader<U> => Draw2D.shader(options)
export const numbers: Draw2D.Numbers<{ readonly gone: "float"; readonly ember: "vec3" }> = { gone: 1, ember: [1, 0, 0] }

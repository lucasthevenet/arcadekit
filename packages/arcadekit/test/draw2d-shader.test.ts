/** What is wrong with a shader before a browser compiles it, and what a page without one draws. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const fragment = "vec4 shade(vec2 at) { return picture(at); }"
/** What a page writes when nothing checks its types. */
const defining = (options: object) => () => Draw2D.shader({ name: "Glow", fragment, ...options } as Draw2D.ShaderOptions<{}>)

describe("a shader is refused where it is defined", () => {
  it.each([
    ["without the function that is asked for a color", { fragment: "vec4 color(vec2 at) { return picture(at); }" }, TypeError, "The shader Glow has no vec4 shade(vec2 at)"],
    ["when that gives something else", { fragment: "vec3 shade(vec2 at) { return vec3(1); }" }, TypeError, "The shader Glow has no vec4 shade(vec2 at)"],
    ["with a kind of number that there is not", { uniforms: { much: "mat4" } }, TypeError, "Invalid kind mat4 of much in the shader Glow"],
    ["with a kind that every object has", { uniforms: { much: "toString" } }, TypeError, "Invalid kind toString of much in the shader Glow"],
    ["with a name that it has already", { uniforms: { size: "float" } }, TypeError, "Invalid uniform size in the shader Glow"],
    ["with a name of GLSL", { uniforms: { gl_much: "float" } }, TypeError, "Invalid uniform gl_much in the shader Glow"],
    ["with a name that is none in GLSL", { uniforms: { "how much": "float" } }, TypeError, "Invalid uniform how much in the shader Glow"],
    ["with a reach below zero", { reach: -1 }, RangeError, "Invalid reach -1 of the shader Glow"],
    ["with a part of a pixel as its reach", { reach: 0.5 }, RangeError, "Invalid reach 0.5 of the shader Glow"]
  ] as const)("%s", (_, options, kind, message) => {
    expect(defining(options)).toThrow(kind)
    expect(defining(options)).toThrow(message)
  })
  it("and not when all of it is right", () => {
    expect(defining({ uniforms: { much: "float", tint: "vec3" }, reach: 2, fragment: `// White.\n${fragment}` })).not.toThrow()
  })
})

describe("numbers are refused where they are given", () => {
  const Glow = Draw2D.shader({ name: "Glow", uniforms: { much: "float", tint: "vec3" }, fragment })
  it.each([
    ["not a number", { much: NaN, tint: [1, 1, 1] }, "Invalid much NaN for the shader Glow"],
    ["without an end", { much: 1, tint: [1, Infinity, 1] }, "Invalid tint 1,Infinity,1 for the shader Glow"],
    ["missing", { much: 1 }, "Invalid tint undefined for the shader Glow"],
    ["too few", { much: 1, tint: [1, 1] }, "Invalid tint 1,1 for the shader Glow"],
    ["too many", { much: [1, 1], tint: [1, 1, 1] }, "Invalid much 1,1 for the shader Glow"],
    ["text", { much: "1", tint: [1, 1, 1] }, "Invalid much 1 for the shader Glow"]
  ])("when one is %s", (_, numbers, message) => {
    const giving = () => Glow(numbers as unknown as Draw2D.Numbers<{ much: "float"; tint: "vec3" }>)
    expect(giving).toThrow(RangeError)
    expect(giving).toThrow(message)
  })
  it("and not when all of them are there", () => {
    expect(() => Glow({ much: -3, tint: [0, 9, 0.5] })).not.toThrow()
  })
})

it("draws a sprite as it is in a test, which has no browser", () => Effect.runPromise(Effect.gen(function*() {
  const image = {} as CanvasImageSource, box = { x: 1, y: 2, width: 3, height: 4 }, shader = Draw2D.shader({ name: "Same", fragment })()
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Image.add("Image", { image, ...box, shader })
      yield* Draw2D.Sprite.add("Sprite", { image, ...box, region: [0, 0, 8, 8], shader })
    })
  }) {}
  const view = Browser.surface(Page, { size: [100, 100] }), story = yield* Story.run(view)
  const flat = (nodes: readonly Canvas.Node[]): readonly Canvas.Node[] => nodes.flatMap(node => node._tag === "Group" ? flat(node.children) : [node])
  const drawn = flat(story.paint(view) as readonly Canvas.Node[])
  expect(drawn).toEqual([
    expect.objectContaining({ _tag: "Image", image, ...box }), expect.objectContaining({ _tag: "Sprite", image, ...box, region: [0, 0, 8, 8] })
  ])
  // A renderer never hears of the shader.
  for (const node of drawn) expect(node).not.toHaveProperty("shader")
}).pipe(Effect.scoped, Effect.provide(Canvas.layer)) as Effect.Effect<void>))

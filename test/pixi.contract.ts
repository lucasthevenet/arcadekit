import { Effect } from "effect"
import type { Asset } from "arcadekit/assets"
import type { Browser } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Art, Sprint } from "./fixtures/assets/assets.ts"

Pixi.node(Sprint, { size: [320, 180] }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error undeclared assets
  void h.assets
  return h.circle("dot", { x: yield* sprint.x, radius: 8, fill: 0xaa4400 })
}))

Pixi.node(Sprint, { size: [320, 180], assets: Art }, h => {
  // @ts-expect-error the course is data, not an image
  h.sprite("bad", h.assets.course)
  // @ts-expect-error renderer-specific vocabulary
  h.camera("wrong")
  // @ts-expect-error a frame is a rectangle
  h.sprite("short", h.assets.car, { frame: [0, 1] })
  return h.container("track", h.sprite("car", h.assets.car, { x: h.lerp(sprint => sprint.x) }))
})

/** What a view in a container needs reaches the view with the canvas, however deep it is. */
const size = [320, 180] as const
const car = Pixi.node(Sprint, { assets: Art }, h => h.sprite("car", h.assets.car))
const dot = Pixi.node(Sprint, h => h.circle("dot", { radius: 8, fill: 0xaa4400 }))
const deep = Pixi.node(Sprint, { size }, Effect.fnUntraced(function*(h) {
  return [h.circle("sun", { radius: 8, fill: 0xffcc00 }), h.container("track", { y: 8 }, h.container("cars", ...h.nodes(dot, car)))]
}))
const free = Pixi.node(Sprint, { size }, h => h.container("track", { y: 8 }, h.container("dots", ...h.nodes(dot))))
export const needs: Asset.Store extends Browser.Needs<typeof deep> ? true : false = true
export const needsNothing: Asset.Store extends Browser.Needs<typeof free> ? true : false = false

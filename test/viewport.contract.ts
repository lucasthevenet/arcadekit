import { Context, Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { ArenaLogic, Boost, Play, RallyLogic } from "../examples/rally/rally.ts"
import { PongLogic } from "../examples/pong/pong.ts"

const board = Canvas.scene(ArenaLogic).withAssets({ sign: Asset.text("sign") }).make({
  size: [800, 360],
  view: h => h.paint("sign", ctx => ctx.fillText(h.assets.sign, 0, 0))
})
const arena = Browser.scene(ArenaLogic).make({
  view: h => h.viewport(board, { onMount: ({ send }) => {
    send(new Boost())
    // @ts-expect-error The arena cannot send a parent message.
    send(new Play({ playlist: "race" }))
    return Effect.void
  } })
})
declare const root: Element
const mounted = BrowserHost.run(arena, { map: "training" }, root)
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type WithAssets = Check<Equal<Effect.Services<typeof mounted>, Asset.Store>>

Browser.scene(PongLogic).make({
  view: h => {
    // @ts-expect-error Wrong game for this viewport.
    h.viewport(board)
    // @ts-expect-error Browser scenes are layout, not canvas renderers.
    h.viewport(arena)
    // @ts-expect-error Direct painting belongs in Canvas.scene.
    h.viewport(() => {})
    return h.div()
  }
})
Browser.scene(RallyLogic).make({
  // @ts-expect-error A bound child is a different instance from its parent.
  view: h => h.viewport(board)
})

const court = Canvas.scene(PongLogic).make({ size: [100, 100], view: () => [] })
const rally = Browser.scene(RallyLogic).make({
  view: h => {
    // @ts-expect-error Wrong renderer for the arena.
    h.children.arena(court)
    return h.children.arena(board, { onMount: ({ send }) => {
      send(new Boost())
      // @ts-expect-error Viewport controls use the child message set.
      send(new Play({ playlist: "race" }))
      return Effect.void
    } })
  }
})
const race = BrowserHost.run(rally, {}, root)
export type ChildAssets = Check<Asset.Store extends Effect.Services<typeof race> ? true : false>

class Picking extends Context.Service<Picking, { readonly watch: (canvas: HTMLCanvasElement) => void }>()("Picking") {}
const plain = Canvas.scene(ArenaLogic).make({ size: [800, 360], view: () => [] })
const switchable = Browser.scene(ArenaLogic).make({
  view: (h, model) => h.viewport(model.boosts ? board : plain, {
    onMount: ({ canvas }) => Effect.map(Picking, service => service.watch(canvas))
  })
})
const switchHost = BrowserHost.run(switchable, { map: "training" }, root)
export type SwitchServices = Check<Equal<Effect.Services<typeof switchHost>, Asset.Store | Picking>>

// run scopes the graphical surface itself, including any declared view assets.
declare const canvas: HTMLCanvasElement
const runPlain = BrowserHost.run(plain, { map: "training" }, canvas)
const runBoard = BrowserHost.run(board, { map: "training" }, canvas)
export type RunServices = [
  Check<Equal<Effect.Services<typeof runPlain>, never>>,
  Check<Equal<Effect.Services<typeof runBoard>, Asset.Store>>
]

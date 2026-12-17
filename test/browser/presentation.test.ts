import { expect, test } from "vitest"
import { Effect, Exit, Schema, Scope } from "effect"
import { Action, Scene, Session } from "arcadekit"
import { Browser, BrowserHost } from "arcadekit/browser"

class Boost extends Action.player("Boost") {}
class Join extends Action.make("Join") {}
class Cancel extends Action.make("Cancel") {}

const Arena = Scene.define({
  name: "Arena", actions: [Boost], model: Schema.Int
}).logic({ init: () => 0, update: { Boost: $ => $.set($.model + 1) } })
const WebArena = Browser.scene(Arena).make({
  view: (h, model) => h.section(
    h.viewport((ctx, state) => {
      ctx.fillStyle = "red"
      ctx.fillRect(0, 0, 10, 10)
      ctx.canvas.dataset.tick = String(state.tick)
    }, { size: [100, 40], onPress: { Space: new Boost() } }),
    h.button.on("click", new Boost()).children("Boost " + model)
  )
})

test("the HTML tree can be removed for ten ticks during a single search", async () => {
  let starts = 0
  let releases = 0
  const target = document.createElement("div")
  document.body.appendChild(target)
  const arena = Scene.child(Arena, { props: {} })
  const pending = Effect.acquireRelease(
    Effect.sync(() => { starts++ }), () => Effect.sync(() => { releases++ })
  ).pipe(Effect.andThen(Effect.never))
  const Rally = Scene.define({
    name: "Rally", actions: [Join, Cancel], children: () => ({ arena })
  }).logic({
    update: { Join: $ => $.run(arena.join(pending)), Cancel: $ => $.run(arena.cancelJoin()) }
  })
  const WebRally = Browser.scene(Rally).make({
    view: h => h.main(
      h.children.arena(WebArena),
      h.children.arena.pending
        ? h.button.on("click", new Cancel()).children("Cancel")
        : h.button.on("click", new Join()).children("Play")
    )
  })
  const owner = Scope.makeUnsafe()
  const run = Effect.runPromise
  const button = (text: string) => Array.from(target.querySelectorAll("button")).find(el => el.textContent === text)
  try {
    const game = await run(Scope.provide(Session.open(Rally, {}), owner))
    const attach = async () => {
      const ui = await run(Scope.fork(owner))
      await run(Scope.provide(BrowserHost.attach(WebRally, game, target), ui))
      return ui
    }
    const ui = await attach()
    await expect.poll(() => target.querySelector("canvas")?.dataset.tick).toBe("0")
    expect(target.querySelector("canvas")!.getContext("2d")!.getImageData(2, 2, 1, 1).data[0]).toBe(255)
    const click = async (text: string) => {
      button(text)!.click()
      // Effect UI is free to schedule its flush. Observe the action receipt
      // rather than assuming dispatch is synchronous with a DOM click.
      await expect.poll(async () => (await run(game.step())).frames.some(f => f.frame.receipts.length > 0)).toBe(true)
      return run(game.read(s => s.current))
    }
    expect((await click("Boost 0")).state.model).toBe(1)
    const before = await click("Play")
    await expect.poll(() => !!button("Cancel")).toBe(true)
    await run(Scope.close(ui, Exit.void))
    expect(target.childElementCount).toBe(0)
    for (let i = 0; i < 10; i++) await run(game.step())
    expect([starts, releases]).toEqual([1, 0])
    await attach()
    await expect.poll(() => target.querySelector("canvas")?.dataset.tick).toBe(String(before.state.tick + 10))
    const after = await click("Boost 1")
    expect(after.id).toBe(before.id)
    expect(after.state.model).toBe(2)
    await click("Cancel")
    await expect.poll(() => !!button("Play")).toBe(true)
    expect([starts, releases]).toEqual([1, 1])
  } finally {
    await run(Scope.close(owner, Exit.void))
    expect(target.childElementCount).toBe(0)
    target.remove()
  }
})

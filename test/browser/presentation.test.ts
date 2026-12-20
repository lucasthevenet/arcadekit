import { expect, test } from "vitest"
import { Effect, Exit, Schema, Scope } from "effect"
import { Message, Input, Scene, Session, Tick } from "arcadekit"
import { Browser, BrowserHost, Canvas, Renderer } from "arcadekit/browser"

class Boost extends Message.player("Boost") {}
class Join extends Message.make("Join") {}
class Cancel extends Message.make("Cancel") {}

const Arena = Scene.define({
  name: "Arena", messages: [Boost], model: Schema.Int
}).logic({ init: () => 0, update: { Boost: $ => $.set($.model + 1) } })
const Board = Canvas.scene(Arena).make({
  size: [100, 40], profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
  view: h => h.paint("board", ctx => {
    ctx.fillStyle = "red"
    ctx.fillRect(0, 0, 10, 10)
    ctx.canvas.dataset.tick = String(h.tick)
  })
})
const WebArena = Browser.scene(Arena).make({
  view: (h, model) => h.section(
    h.viewport(Board),
    h.button.on("click", new Boost()).children("Boost " + model)
  )
})

test("a browser view can attach to a configured root without acquiring its resources again", async () => {
  const Root = Scene.define({
    name: "Root", children: () => ({ arena: Scene.child(Arena, { props: {} }) })
  }).logic({})
  let loads = 0
  const Ready = Root.pipe(Scene.withPreparation(Scene.resources(Arena, () =>
    Effect.sync(() => { loads++ }))))
  const screen = Browser.scene(Root).make({ view: h => h.main(h.children.arena(WebArena)) })
  const target = document.body.appendChild(document.createElement("div"))
  try {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const game = yield* Session.open(Ready, {})
      yield* BrowserHost.attach(screen, game, target)
      yield* Effect.promise(() => expect.poll(() => target.querySelector("button")?.textContent).toBe("Boost 0"))
      expect(loads).toBe(1)
    })))
  } finally { target.remove() }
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
    name: "Rally", messages: [Join, Cancel], children: () => ({ arena })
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
      // Effect UI is free to schedule its flush. Observe the message receipt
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

test("two cameras draw the same tick, one handles input, and changing a view preserves the game", async () => {
  let starts = 0
  let releases = 0
  const Game = Scene.define({ name: "Board", model: Schema.Int, messages: [Boost] }).logic({
    init: () => { starts++; return 0 },
    update: { Boost: $ => $.set($.model + 1) }
  })
  const camera = (name: string) => Canvas.scene(Game).make({
    size: [120, 60],
    profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
    view: (h, model) => h.paint("board", ctx => {
      ctx.canvas.dataset.camera = name
      ctx.canvas.dataset.frame = h.tick + "/" + model
    })
  })
  const side = camera("side"), top = camera("top")
  const onMount = ({ canvas, resize }: Browser.Surface<typeof Game.spec>) => Effect.gen(function*() {
    resize([150, 60])
    canvas.dataset.resized = "yes"
    yield* Effect.addFinalizer(() => Effect.sync(() => { releases++ }))
  })
  const Screen = Browser.scene(Game).make({
    view: (h, n) => h.main(
      h.viewport(n === 0 ? side : top, { label: "Board", onMount }),
      h.viewport(top, { key: "mini", label: "Overview", input: false }),
      h.button.on("click", new Boost()).children(String(n))
    )
  })
  const target = document.body.appendChild(document.createElement("div"))
  const owner = Scope.makeUnsafe()
  try {
    const game = await Effect.runPromise(Scope.provide(BrowserHost.mountEffect(Screen, {}, target), owner))
    const cameras = () => Array.from(target.querySelectorAll("canvas"))
    await expect.poll(() => cameras().map(c => c.dataset.camera)).toEqual(["side", "top"])
    const [first, mini] = cameras()
    expect(first!.width).toBe(150)
    expect(mini!.tabIndex).toBe(-1)
    const key = () => new KeyboardEvent("keydown", { code: "Space" })
    mini!.dispatchEvent(key())
    first!.dispatchEvent(key())
    await expect.poll(() => target.querySelector("button")?.textContent).toBe("1")
    await expect.poll(() => cameras().map(c => c.dataset.camera)).toEqual(["top", "top"])
    expect(cameras()[0]).not.toBe(first)
    expect(cameras()[1]).toBe(mini)
    expect(cameras()[0]!.dataset.frame).toBe(mini!.dataset.frame)
    expect(releases).toBe(1)
    first!.dispatchEvent(key())
    target.querySelector("button")!.click()
    await expect.poll(() => target.querySelector("button")?.textContent).toBe("2")
    expect(await Effect.runPromise(game.read(s => s.model))).toBe(2)
    expect(starts).toBe(1)
    await Effect.runPromise(game.stop)
    expect(releases).toBe(2)
    expect(target.childElementCount).toBe(0)
  } finally {
    await Effect.runPromise(Scope.close(owner, Exit.void))
    target.remove()
  }
})

test("device acquisition failures reach the browser runner and release the tree", async () => {
  const target = document.body.appendChild(document.createElement("div"))
  const failure = new Error("device unavailable")
  const broken = Renderer.define<null, never, Error>({
    draw: null, open: () => Effect.fail(failure)
  }).scene(Arena).make({ size: [100, 50], view: () => [] })
  const Screen = Browser.scene(Arena).make({ view: h => h.viewport(broken) })
  try {
    const error = await Effect.runPromise(Effect.flip(BrowserHost.run(Screen, {}, target)))
    expect(error).toBeInstanceOf(Browser.ViewportError)
    expect(error).toMatchObject({ scene: "Arena", cause: failure })
    expect(target.childElementCount).toBe(0)
  } finally {
    target.remove()
  }
})

test("two placements of the same child logic isolate held controls and player commands by instance", async () => {
  const Driver = Scene.define({
    name: "Driver", clock: Tick.fixed(60), input: Input.layout({ steer: Input.axis() }), messages: [Boost],
    model: Schema.Struct({ x: Schema.Int, boosts: Schema.Int })
  }).logic({
    init: () => ({ x: 0, boosts: 0 }),
    step: $ => $.evolve({ x: x => x + $.input.steer }),
    update: { Boost: $ => $.evolve({ boosts: n => n + 1 }) }
  })
  const Race = Scene.define({
    name: "Race", clock: Tick.fixed(60), children: () => ({
      left: Scene.child(Driver, { props: {} }), right: Scene.child(Driver, { props: {} })
    })
  }).logic({})
  const Lane = Canvas.scene(Driver).make({
    size: [150, 80],
    profiles: [{
      name: "Controls",
      bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
      onPress: { Space: new Boost() }
    }],
    view: (h, model) => h.paint("lane", ctx => {
      ctx.canvas.dataset.x = String(model.x)
      ctx.canvas.dataset.boosts = String(model.boosts)
    })
  })
  const WebRace = Browser.scene(Race).make({
    view: h => h.div(h.children.left(Lane, { label: "Left" }), h.children.right(Lane, { label: "Right" }))
  })
  const root = document.body.appendChild(document.createElement("div"))
  const owner = Scope.makeUnsafe()
  try {
    await Effect.runPromise(Scope.provide(BrowserHost.mountEffect(WebRace, {}, root), owner))
    await expect.poll(() => root.querySelectorAll("canvas[data-x]").length).toBe(2)
    const [left, right] = Array.from(root.querySelectorAll("canvas"))
    expect(left!.dataset.instance).not.toEqual(right!.dataset.instance)
    left!.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight" }))
    right!.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }))
    await expect.poll(() => Number(left!.dataset.x)).toBeGreaterThan(1)
    await expect.poll(() => right!.dataset.boosts).toBe("1")
    expect(right!.dataset.x).toBe("0")
    expect(left!.dataset.boosts).toBe("0")
  } finally {
    await Effect.runPromise(Scope.close(owner, Exit.void))
    root.remove()
  }
})

test("an instance rejects two active control profiles and releases both canvases", async () => {
  const Screen = Browser.scene(Arena).make({
    view: h => h.main(h.viewport(Board), h.viewport(Board, { key: "second" }))
  })
  const target = document.body.appendChild(document.createElement("div"))
  try {
    const failure = await Effect.runPromise(Effect.flip(BrowserHost.run(Screen, {}, target)))
    expect(failure).toBeInstanceOf(Browser.ViewportError)
    expect(failure).toMatchObject({ scene: "Arena", cause: new TypeError(
      "Only one viewport can own input for Arena. Set input to false on the secondary view."
    ) })
    expect(target.childElementCount).toBe(0)
  } finally {
    target.remove()
  }
})

test("the active camera can change without a new game", async () => {
  const Screen = Browser.scene(Arena).make({
    view: (h, boosts) => h.main(
      h.viewport(Board, { key: "left", input: boosts === 0 }),
      h.viewport(Board, { key: "right", input: boosts !== 0 }),
      h.output(String(boosts))
    )
  })
  const target = document.body.appendChild(document.createElement("div"))
  const owner = Scope.makeUnsafe()
  try {
    const host = await Effect.runPromise(Scope.provide(BrowserHost.mountEffect(Screen, {}, target), owner))
    const cameras = () => Array.from(target.querySelectorAll("canvas"))
    const press = (index: number) => cameras()[index]!.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }))
    await expect.poll(() => cameras().map(c => c.tabIndex)).toEqual([0, -1])
    press(0)
    await expect.poll(() => cameras().map(c => c.tabIndex)).toEqual([-1, 0])
    press(0)
    press(1)
    await expect.poll(() => target.querySelector("output")?.value).toBe("2")
    await Effect.runPromise(host.stop)
  } finally {
    await Effect.runPromise(Scope.close(owner, Exit.void))
    target.remove()
  }
})

test("a paused child keeps its canvas and a sleeping child resumes the same game", async () => {
  const App = Scene.define({
    name: "App", model: Schema.Int, messages: [Join],
    children: ({ model }) => ({
      arena: Scene.child(Arena, {
        props: {}, status: model === 1 ? "paused" : model === 2 ? "sleeping" : "active"
      })
    })
  }).logic({ init: () => 0, update: { Join: $ => $.set($.model + 1) } })
  const Screen = Browser.scene(App).make({
    view: h => h.main(h.children.arena(WebArena), h.button.attr("id", "next")
      .on("click", new Join()).children(h.children.arena.status ?? "absent"))
  })
  const target = document.body.appendChild(document.createElement("div"))
  const owner = Scope.makeUnsafe()
  try {
    await Effect.runPromise(Scope.provide(BrowserHost.mountEffect(Screen, {}, target), owner))
    const canvas = () => target.querySelector("canvas")
    const advance = async (status: string) => {
      const next = target.querySelector<HTMLButtonElement>("#next")!
      next.click()
      await expect.poll(() => next.textContent).toBe(status)
    }
    await expect.poll(() => canvas()?.dataset.tick).toBeDefined()
    const first = canvas()!
    target.querySelector<HTMLButtonElement>("section button")!.click()
    await expect.poll(() => target.querySelector("section button")?.textContent).toBe("Boost 1")
    await advance("paused")
    expect(canvas()).toBe(first)
    first.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }))
    await advance("sleeping")
    expect(canvas()).toBeNull()
    await advance("active")
    await expect.poll(() => canvas()?.dataset.instance).toBe(first.dataset.instance)
    expect(target.querySelector("section button")?.textContent).toBe("Boost 1")
  } finally {
    await Effect.runPromise(Scope.close(owner, Exit.void))
    target.remove()
  }
})

class Toggle extends Message.make("Toggle") {}
const panel = { model: Schema.Struct({ open: Schema.Boolean }), messages: [Toggle] } as const
const Local = Browser.scene(Arena, panel).make({
  init: () => ({ open: false }),
  update: { Toggle: $ => $.evolve({ open: value => !value }) },
  view: (h, score) => h.div(
    h.button.on("click", new Toggle()).children(h.local.open ? "Hide" : "Show"),
    h.button.on("click", new Boost()).children("Boost " + score)
  )
})

test("local messages stay on one keyed screen while a game button dispatches once", async () => {
  const owner = Scope.makeUnsafe()
  const a = document.createElement("div"), b = document.createElement("div")
  document.body.append(a, b)
  const run = Effect.runPromise
  try {
    const game = await run(Scope.provide(Session.open(Arena, {}), owner))
    const checkpoint = await run(game.checkpoint)
    const ui = await run(Scope.fork(owner))
    await run(Scope.provide(BrowserHost.attach(Local, game, a), ui))
    await run(Scope.provide(BrowserHost.attach(Local, game, b), owner))
    await expect.poll(() => a.textContent).toBe("ShowBoost 0")
    a.querySelector("button")!.click()
    await expect.poll(() => a.textContent).toBe("HideBoost 0")
    expect(b.textContent).toBe("ShowBoost 0")
    expect(await run(game.checkpoint)).toBe(checkpoint)
    expect((await run(game.step())).receipts).toHaveLength(0)
    b.querySelectorAll("button")[1]!.click()
    await expect.poll(async () => (await run(game.step())).receipts.length).toBe(1)
    await expect.poll(() => a.textContent).toBe("HideBoost 1")
    expect(b.textContent).toBe("ShowBoost 1")
    await run(Scope.close(ui, Exit.void))
    await run(Scope.provide(BrowserHost.attach(Local, game, a), owner))
    await expect.poll(() => a.textContent).toBe("ShowBoost 1")
  } finally {
    await run(Scope.close(owner, Exit.void))
    a.remove()
    b.remove()
  }
})

test("screen registration rejects duplicate, reserved, player and game tags at runtime", () => {
  expect(() => Arena.local(new Toggle() as never)).toThrow(/Unknown game message/)
  class Shadow extends Message.make("Boost") {}
  class Reserved extends Message.make("@arcadekit/dispatch") {}
  for (const messages of [[Toggle, Toggle], [Boost], [Shadow], [Reserved]]) {
    expect(() => Browser.scene(Arena, { ...panel, messages } as never)).toThrow(TypeError)
  }
})

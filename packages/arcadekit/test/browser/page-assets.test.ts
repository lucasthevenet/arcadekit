/**
 * What `Node.load` gives to nodes that are drawn on a real surface: nothing until it is there, the same value to all who
 * ask, and an error of the store when it cannot be had. A lease goes with the node that took it.
 */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Layer, Logger } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas } from "arcadekit/browser"
import { present, presentUntil, stage } from "../surfaces.ts"

const bindings = Layer.provide(Input.layerStore({ key: "page-assets" }), KeyValueStore.layerMemory)

/** Poll until a check holds. A busy machine is slow, so only a result that never comes is a failure. */
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

/** A loader a test opens by hand, so "while it loads" is a state a check can hold the page in. */
function gate(url: string) {
  let open!: (text: string) => void
  let fail!: (cause: unknown) => void
  const waiting = new Promise<string>((resolve, reject) => {
    open = resolve
    fail = reject
  })
  // A rejected promise with nobody waiting yet is an unhandled rejection in some browsers.
  waiting.catch(() => {})
  const ref = Asset.from(url, Asset.loader<string>("gated", {
    decode: () => Effect.tryPromise({ try: () => waiting, catch: cause => cause })
  }))
  return { ref, open, fail }
}

const Pad = Input.actions("Assets", { Clear: Input.button(), Swap: Input.button() })
const PadKeys = Input.bind(Pad, { Clear: [Input.key("KeyC")], Swap: [Input.key("KeyS")] })

const size = [64, 64] as const
/** A square in the color that it loads. */
class Tag extends Node.Service<Tag>()("Tag", {
  make: Effect.fnUntraced(function*({ color, y }: { readonly color: Asset.Ref<string>; readonly y: number }) {
    const fill = yield* Node.load(color)
    yield* Canvas.paint(h => Effect.map(fill, fill =>
      fill === undefined ? null : h.rect("tag", { x: 0, y, width: 8, height: 8, fill })))
  })
}) {}
/** A tag that a key takes away or changes for a new one, and another one that stays. */
class Board extends Node.Service<Board>()("Board", {
  make: Effect.fnUntraced(function*({ first, second }: { readonly first: Asset.Ref<string>; readonly second: Asset.Ref<string> }) {
    const tags = yield* Node.group("Tags", Tag)
    yield* tags.spawn({ color: first, y: 0 })
    yield* Tag.add("Other", { color: second, y: 20 })
    yield* Node.connect(Seat.anyone.pressed(Pad.Clear), () => tags.free())
    yield* Node.connect(Seat.anyone.pressed(Pad.Swap), () => Effect.andThen(tags.free(), tags.spawn({ color: first, y: 0 })))
  })
}) {}
const view = Browser.surface(Board, { size, label: "A board" })
const cyan = Asset.text("data:text/plain,cyan"), clear = [0, 0, 0, 0], shown = { cyan: [0, 255, 255, 255], lime: [0, 255, 0, 255] }

/** The page under one store this test owns, so it can read the leases that store holds. */
const attach = (first: Asset.Ref<string>, second: Asset.Ref<string>) => Effect.gen(function*() {
  const element = yield* stage, store = yield* Asset.make()
  const handle = yield* Browser.attach(view, element, { props: { first, second } }).pipe(
    Effect.provideService(Asset.Store, store), Effect.provide([bindings, Canvas.layer, Input.layer(PadKeys)]))
  yield* presentUntil(handle, () => element.querySelector("canvas") !== null)
  const press = (code: string) => Effect.gen(function*() {
    document.dispatchEvent(new KeyboardEvent("keydown", { code }))
    yield* handle.tick
    document.dispatchEvent(new KeyboardEvent("keyup", { code }))
    yield* handle.tick
  })
  return {
    press, stats: () => Effect.runSync(store.stats),
    /** Draw a frame, and read both tags from it. */
    seen: () => {
      present(handle)
      const ctx = element.querySelector("canvas")!.getContext("2d")!
      return [2, 22].map(y => [...ctx.getImageData(2, y, 1, 1).data])
    }
  }
})

it.live("draws nothing for what is still loading, while everything else goes on", () => Effect.gen(function*() {
  const slow = gate("data:text/plain,slow"), page = yield* attach(slow.ref, cyan)
  yield* until(() => expect(page.seen()).toEqual([clear, shown.cyan]))
  slow.open("lime")
  yield* until(() => expect(page.seen()).toEqual([shown.lime, shown.cyan]))
}))

it.live("leaves no lease behind when a node goes away while it loads, or the whole page does", () => Effect.gen(function*() {
  const gone = gate("data:text/plain,gone"), page = yield* attach(gone.ref, cyan)
  yield* until(() => expect(page.stats()).toMatchObject({ loading: 1, leases: 2 }))
  yield* page.press("KeyC")
  gone.open("lime")
  yield* until(() => expect(page.stats()).toMatchObject({ loading: 0, leases: 1 }))
  expect(page.seen()).toEqual([clear, shown.cyan])

  const late = gate("data:text/plain,late")
  const stats = yield* Effect.scoped(Effect.gen(function*() {
    const page = yield* attach(late.ref, late.ref)
    yield* until(() => expect(page.stats().loading).toBe(1))
    return page.stats
  }))
  late.open("lime")
  yield* until(() => expect(stats()).toMatchObject({ loading: 0, leases: 0 }))
}))

it.live("shares what two nodes load, and gives each a lease that ends with its node", () => Effect.gen(function*() {
  const page = yield* attach(cyan, cyan)
  yield* until(() => expect(page.seen()).toEqual([shown.cyan, shown.cyan]))
  expect(page.stats()).toMatchObject({ resident: 1, leases: 2 })
  // Each new node takes a lease, and the ones before it have given theirs back.
  for (let i = 0; i < 5; i++) yield* page.press("KeyS")
  yield* until(() => expect(page.stats().leases).toBe(2))
  yield* page.press("KeyC")
  yield* until(() => expect(page.stats().leases).toBe(1))
  expect(page.seen()).toEqual([clear, shown.cyan])
}))

it.live("ends the page with the error of the store when what it draws cannot be loaded, and logs why", () => Effect.gen(function*() {
  const logged: string[] = [], logger = Logger.make(({ message, cause }) => { logged.push(`${String(message)} ${Cause.pretty(cause)}`) })
  const element = yield* stage, broken = gate("data:text/plain,broken")
  const running = yield* Effect.forkScoped(
    Browser.run(view, element, { props: { first: broken.ref, second: cyan } }).pipe(
      Effect.provide([Layer.provide(Asset.layer(), KeyValueStore.layerMemory), bindings, Canvas.layer, Input.layer(PadKeys), Logger.layer([logger])]))
  )
  yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
  broken.fail(new Error("no bytes"))
  const exit = yield* Fiber.await(running)
  // It is the machine or the network that failed and not the drawing, so this is no `PaintFailed`.
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({ _tag: "AssetLoadError", stage: "decode" })
  // `Effect.runFork` keeps the failure to itself, so without this line the page is black and nothing says why.
  expect(logged).toHaveLength(1)
  expect(logged[0]).toMatch(/The game stopped[^]*Asset decode failed for data:text\/plain,broken[^]*no bytes/)
}))

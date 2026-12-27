/** IndexedDB saves of a race a page holds, as pages of `packages/arcadekit/test/browser/save.test.ts` and the browser matrix. */
import { type Context, Effect, Option, Schema } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { IndexedDB, Save } from "arcadekit/save"
import { PadKeys } from "./fixtures/race/race.ts"
import { DefaultKeys, Lobby, PauseMenu, Racing, RelayScreen, Results, type WindRelay } from "./fixtures/relay/relay.ts"
import { services, stage } from "./surfaces.ts"

const database = "arcadekit-save-test"
const slot = "local"
const resume = Save.define("resume", { version: 1, schema: Schema.String })
const store = IndexedDB.layer(database)

/** The relay on a page, with the means to press a key for one tick. */
const relay = Effect.gen(function*() {
  const element = yield* stage
  const handle = yield* Effect.provide(Browser.attach(RelayScreen, element).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys))), Canvas.layer), { page } = handle
  const press = (code: string) => Effect.gen(function*() {
    element.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true }))
    element.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true }))
    yield* handle.tick
  })
  /** The screens that are on, and the race under them. */
  const seen = () => {
    const on = new Set(page.tree.nodes().map(({ kind }) => kind.key))
    return {
      screens: [Lobby, Racing, PauseMenu, Results].map(({ key }) => key).filter(key => on.has(key)),
      checkpoint: [...page.sessions.values()][0]?.running?.checkpoint()
    }
  }
  /** Do what a click in the view of the relay would. */
  const click = (what: (relay: Context.Service.Shape<typeof WindRelay>) => Effect.Effect<void>) => {
    // `read` would run the Effect itself, and this one is for the page to run.
    const { doing } = handle.read(relay => ({ doing: what(relay) }))
    page.raise({ _tag: "@arcadekit/raised", source: "", node: page.root.id, doing })
  }
  return { handle, press, seen, click }
})

export function create() {
  return Effect.runPromise(Effect.gen(function*() {
    const page = yield* relay
    yield* page.press("Enter")
    yield* page.press("Space")
    yield* page.press("KeyP")
    return yield* resume.write({ slot, value: page.seen().checkpoint!, expectedRevision: 0 })
  }).pipe(Effect.scoped, Effect.provide(services), Effect.provide(store)))
}

export function restore() {
  return Effect.runPromise(Effect.gen(function*() {
    const saved = Option.getOrThrow(yield* resume.read(slot))
    const page = yield* relay
    page.click(relay => relay.resume({ runId: "browser", checkpoint: saved.value }))
    // Two ticks show that the pause holds the race at the saved one.
    yield* page.handle.tick
    yield* page.handle.tick
    const { screens, checkpoint } = page.seen()
    return { screens, held: checkpoint === saved.value }
  }).pipe(Effect.scoped, Effect.provide(services), Effect.provide(store)))
}

export function compete() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const left = yield* IndexedDB.make(database)
    const right = yield* IndexedDB.make(database)
    const writers = yield* Effect.forEach([left, right], db => Effect.gen(function*() {
      const saved = Option.getOrThrow(yield* resume.read(slot).pipe(Effect.provideService(Save.Store, db)))
      return { db, saved }
    }))
    const results = yield* Effect.forEach(writers, ({ db, saved }) =>
      resume.write({ slot, value: saved.value, expectedRevision: saved.revision }).pipe(
        Effect.provideService(Save.Store, db),
        Effect.match({ onSuccess: n => String(n), onFailure: error => error._tag })
      ), { concurrency: "unbounded" })
    return results.sort()
  })))
}

export function overflow() {
  return Effect.runPromise(Effect.gen(function*() {
    // Random bytes keep this payload large even when a browser compresses stored strings.
    const bytes = new Uint8Array(2 * 1024 * 1024)
    for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536))
    const value = new TextDecoder("iso-8859-1").decode(bytes)
    const error = yield* Effect.flip(resume.write({ slot, value, expectedRevision: 2 }))
    const current = Option.getOrThrow(yield* resume.read(slot))
    const previous = Option.getOrThrow(yield* resume.readPrevious(slot))
    return [error._tag, current.revision, previous.revision]
  }).pipe(Effect.provide(store)))
}

export function remove() {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(database)
    request.onblocked = () => reject(new Error("Leaked a database connection"))
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  })
}

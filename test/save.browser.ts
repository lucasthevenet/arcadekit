/** IndexedDB saves of a whole tree of sessions, as pages of `test/browser/save.test.ts` and the browser matrix. */
import { Effect, Option, Schema } from "effect"
import { Browser } from "arcadekit/browser"
import { IndexedDB, Save } from "arcadekit/save"
import { Pad, Race } from "../examples/race/race.ts"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"
import { Keys, Resume, WindRelay } from "../examples/relay/relay.ts"
import { services, stage } from "./surfaces.ts"

const database = "arcadekit-save-test"
const slot = "local"
const resume = Save.define("resume", { version: 1, schema: Schema.String })
const store = IndexedDB.layer(database)

/** The relay on a page, with the means to press a key for one tick. */
const relay = Effect.gen(function*() {
  const element = yield* stage
  const handle = yield* Browser.attach(RelayScreen, element, { actions: [Keys, Pad] })
  const press = (code: string) => Effect.gen(function*() {
    element.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true }))
    element.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true }))
    yield* handle.tick
  })
  /** The relay and the screens it opened, with the race under them. */
  const seen = () => {
    const race = [...handle.shell.sessions.values()].find(({ program }) => program.name === Race.name)
    return {
      scenes: handle.shell.state.nodes.flatMap(({ path }) => {
        const [, relay, screen, ...inner] = path.split("/")
        return relay === WindRelay.name && inner.length === 0 ? [screen ?? relay] : []
      }),
      checkpoint: race?.checkpoint()
    }
  }
  return { handle, press, seen }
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
    page.handle.shell.raise({ path: `Host/${WindRelay.name}`, message: new Resume({ runId: "browser", checkpoint: saved.value }) })
    // One tick hears the message and opens the race, the next one shows that the pause holds it at the saved tick.
    yield* page.handle.tick
    yield* page.handle.tick
    const { scenes, checkpoint } = page.seen()
    return { scenes, held: checkpoint === saved.value }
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

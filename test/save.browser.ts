import { Effect, Option, Schema } from "effect"
import { Session } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { IndexedDB, Save } from "arcadekit/save"
import { PauseRun, Start, WindRelay } from "../examples/relay/relay.ts"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"

const database = "arcadekit-save-test"
const slot = "local"
const resume = Save.define("resume", { version: 1, schema: Schema.String })
const store = IndexedDB.layer(database)

export function create() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const match = yield* Session.open(WindRelay, {})
    yield* match.send(WindRelay, new Start({ runId: "browser" }))
    yield* match.step()
    yield* match.send(WindRelay, new PauseRun())
    yield* match.step()
    return yield* resume.write({ slot, value: yield* match.checkpoint, expectedRevision: 0 })
  })).pipe(Effect.provide(store)))
}

export function restore() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const saved = Option.getOrThrow(yield* resume.read(slot))
    const canvas = document.createElement("canvas")
    const match = yield* BrowserHost.restore(RelayScreen, saved.value, canvas)
    return yield* match.read(s => s.scenes.map(m => [m.name, m.status, m.state.tick]))
  })).pipe(Effect.provide(store)))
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

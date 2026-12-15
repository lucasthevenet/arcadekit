import * as Effect from "effect/Effect"
import { check, failure, type Store, type Selector, type Change, type Failure } from "./store.js"

const table = "results"
function transaction<A>(db: IDBDatabase, selector: Selector, change: Change<A>) {
  return Effect.callback<A, Failure>(resume => {
    let tx: IDBTransaction
    let result: A
    let error: unknown
    try {
      tx = db.transaction(table, "readwrite", { durability: "strict" })
      const store = tx.objectStore(table)
      const request = "key" in selector ? store.get([selector.queue, selector.key]) :
        store.index("due").get(IDBKeyRange.bound([selector.queue, 0], [selector.queue, selector.due]))
      tx.oncomplete = () => resume(Effect.succeed(result))
      tx.onabort = () => resume(Effect.fail(failure(error ?? tx.error)))
      request.onsuccess = () => {
        try {
          const { value, write } = change(check(selector, request.result))
          if (write) store.put(write)
          result = value
        } catch (cause) {
          error = cause
          tx.abort()
        }
      }
    } catch (cause) { return resume(Effect.fail(failure(cause))) }
    return Effect.sync(() => {
      try { tx.abort() } catch { /* Already settled. */ }
    })
  })
}

/** Use a dedicated database. A result and its pending message share one durable record. */
export function make(name: string) {
  const open = Effect.callback<IDBDatabase, Failure>(resume => {
    let blocked = false
    try {
      const request = indexedDB.open(name, 1)
      request.onblocked = () => {
        blocked = true
        resume(Effect.fail(failure(new Error("Outbox database blocked"))))
      }
      request.onerror = () => { if (!blocked) resume(Effect.fail(failure(request.error))) }
      request.onupgradeneeded = () => {
        if (blocked) return request.transaction?.abort()
        const store = request.result.createObjectStore(table, { keyPath: ["queue", "key"] })
        store.createIndex("due", ["queue", "due"])
      }
      request.onsuccess = () => {
        const db = request.result
        if (blocked) return db.close()
        db.onversionchange = () => db.close()
        resume(Effect.succeed(db))
      }
    } catch (cause) { resume(Effect.fail(failure(cause))) }
  })
  return Effect.map(Effect.acquireRelease(open, db => Effect.sync(() => db.close())), (db): Store => ({
    transaction: (selector, change) => transaction(db, selector, change)
  }))
}

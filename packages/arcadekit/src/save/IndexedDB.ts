import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import {
  Store, readError, revise, select, storageError, writeError, type Key, type QuotaExceeded, type Service, type StorageError
} from "./store.js"

const table = "saves"

function open(database: string) {
  return Effect.callback<IDBDatabase, StorageError | QuotaExceeded>(resume => {
    let failed = false
    function fail(cause: unknown) {
      if (failed) return
      failed = true
      resume(Effect.fail(storageError("open", cause)))
    }
    try {
      const request = globalThis.indexedDB.open(database, 1)
      request.onblocked = () => fail(new Error("Database upgrade blocked by another connection"))
      request.onerror = () => fail(request.error)
      request.onupgradeneeded = () => {
        if (failed) request.transaction?.abort()
        else request.result.createObjectStore(table)
      }
      request.onsuccess = () => {
        const db = request.result
        if (failed) return db.close()
        db.onversionchange = () => db.close()
        resume(Effect.succeed(db))
      }
    } catch (cause) {
      fail(cause)
    }
  })
}

// Keep get and put in one transaction. Yielding to an Effect between them can auto-commit IndexedDB.
function transaction<A, E>(
  db: IDBDatabase, key: Key, mode: IDBTransactionMode,
  apply: (raw: unknown, store: IDBObjectStore, id: string[]) => A, error: (cause: unknown) => E
) {
  return Effect.callback<A, E>(resume => {
    let tx: IDBTransaction
    let store: IDBObjectStore
    let request: IDBRequest<unknown>
    const id = [key.name, key.slot]
    try {
      tx = db.transaction(table, mode)
      store = tx.objectStore(table)
      request = store.get(id)
    } catch (cause) {
      return resume(Effect.fail(error(cause)))
    }
    let result: A
    let failure: unknown
    tx.oncomplete = () => resume(Effect.succeed(result))
    tx.onabort = () => resume(Effect.fail(error(failure ?? tx.error)))
    request.onsuccess = () => {
      try {
        result = apply(request.result, store, id)
      } catch (cause) {
        failure = cause
        tx.abort()
      }
    }
    return Effect.sync(() => {
      try { tx.abort() } catch { /* Already committed or aborted. */ }
    })
  })
}

/** Open a dedicated database for this game's saves. The surrounding scope owns the connection. */
export function make(database: string): Effect.Effect<Service, StorageError | QuotaExceeded, Scope.Scope> {
  return Effect.map(Effect.acquireRelease(open(database), db => Effect.sync(() => db.close())), db => ({
    read: (key, previous) => transaction(db, key, "readonly", raw => select(key, raw, previous), readError),
    compareAndSet: change => transaction(db, change, "readwrite", (raw, store, id) => {
      const history = revise(change, raw)
      store.put(history, id)
      return history.current.revision
    }, writeError)
  }))
}

export const layer = (database: string) => Layer.effect(Store, make(database))

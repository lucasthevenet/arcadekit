import * as Effect from "effect/Effect"
import { check, failure, type Store } from "./store.js"

/** The caller owns the connection. Compatible with Node's DatabaseSync. */
export interface Database {
  exec(sql: string): void
  prepare(sql: string): {
    get(...params: (string | number)[]): { [key: string]: unknown } | undefined
    run(...params: (string | number | null)[]): unknown
  }
}
export function make(db: Database): Store {
  db.exec(`CREATE TABLE IF NOT EXISTS arcadekit_outbox (
    queue TEXT NOT NULL, id TEXT NOT NULL, due INTEGER, body TEXT NOT NULL,
    PRIMARY KEY (queue, id)
  );
  CREATE INDEX IF NOT EXISTS arcadekit_outbox_due ON arcadekit_outbox (queue, due, id) WHERE due IS NOT NULL;`)
  const get = db.prepare("SELECT body FROM arcadekit_outbox WHERE queue = ? AND id = ?")
  const next = db.prepare("SELECT body FROM arcadekit_outbox WHERE queue = ? AND due <= ? ORDER BY due, id LIMIT 1")
  const put = db.prepare(`INSERT INTO arcadekit_outbox(queue, id, due, body) VALUES (?, ?, ?, ?)
    ON CONFLICT(queue, id) DO UPDATE SET due=excluded.due, body=excluded.body`)
  return {
    transaction: (selector, change) => Effect.try({
      try() {
        db.exec("BEGIN IMMEDIATE")
        try {
          const entry = "key" in selector ? get.get(selector.queue, selector.key) : next.get(selector.queue, selector.due)
          const { value, write } = change(check(selector, entry && JSON.parse(String(entry["body"]))))
          if (write) put.run(write.queue, write.key, write.due, JSON.stringify(write))
          db.exec("COMMIT")
          return value
        } catch (cause) {
          if ((db as { isTransaction?: boolean }).isTransaction !== false) db.exec("ROLLBACK")
          throw cause
        }
      },
      catch: failure
    })
  }
}

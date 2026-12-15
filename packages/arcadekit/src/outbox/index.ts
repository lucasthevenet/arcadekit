/** Commit results and queue their delivery, with storage adapters for different hosts. */
export * as Outbox from "./Outbox.js"
/** Persist queued deliveries in a SQLite database. */
export * as SQLite from "./SQLite.js"
/** Store pending deliveries in the browser so they survive a page reload. */
export * as IndexedDB from "./IndexedDB.js"

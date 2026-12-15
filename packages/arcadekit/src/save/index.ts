/** Define a schema for persistent data, migrate older versions and detect conflicting writes. */
export * as Save from "./Save.js"
/** Store versioned saves in the browser and provide the store to a game as an Effect layer. */
export * as IndexedDB from "./IndexedDB.js"

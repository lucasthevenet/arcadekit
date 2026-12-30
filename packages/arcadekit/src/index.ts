/** Declare what a game tells the page around it, and what the authority of a match tells the game. */
export * as Message from "./Message.js"
/** Give each player of a match a branch of the game, and ask who is there. */
export * as Player from "./Player.js"
/** Say who may know something of a game, and what a rule does where it is not known. */
export * as Known from "./Known.js"
/** Give each person at this machine a branch of the page, with their own keys, menus and view of a match. */
export * as Seat from "./Seat.js"
/** Declare what a player can do, with the default bindings, sample it into frames and rebind it. */
export * as Input from "./Input.js"
/** Build a game as a tree of nodes, each an Effect service with its own state, children and signals. */
export * as Node from "./Node.js"
/** Give a node modes, such as calm and chasing, and end what belongs to one when the node leaves it. */
export * as Mode from "./Mode.js"
/** Place nodes in the plane, each relative to the one above it. */
export * as Node2D from "./Node2D.js"
/** Place nodes in space, each relative to the one above it. */
export * as Node3D from "./Node3D.js"
/** Choose a fixed simulation rate and convert elapsed time into whole steps and an interpolation fraction. */
export * as Tick from "./Tick.js"
/** Run a game for as long as a node of a page lives, or headless: on this machine, over a link or as a replay. */
export * as Session from "./Session.js"
/** Run an Effect once a match confirms what a game announced. Use an outbox for results that must survive a restart. */
export * as Policy from "./Policy.js"

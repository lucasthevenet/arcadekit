/** Declare what one scene tells another, or itself. */
export * as Message from "./Message.js"
/** Name the members of a match and the seats of one machine. */
export * as Player from "./Player.js"
/** Declare what a player can do, with the default bindings, sample it into frames and rebind it. */
export * as Input from "./Input.js"
/** Build a game as a tree of nodes, each an Effect service with its own state, children and signals. */
export * as Node from "./Node.js"
/** Place nodes in the plane, each relative to the one above it. */
export * as Node2D from "./Node2D.js"
/** Place nodes in space, each relative to the one above it. */
export * as Node3D from "./Node3D.js"
/** Declare what a scene is, give it deterministic logic and select the scenes below it. */
export * as Scene from "./Scene.js"
/** Choose a fixed simulation rate and convert elapsed time into whole steps and an interpolation fraction. */
export * as Tick from "./Tick.js"
/** Select a simulation from a local scene, or run one headless: on this machine, over a link or as a replay. */
export * as Session from "./Session.js"
/** Run an Effect once a match confirms what a scene emitted. Use an outbox for results that must survive a restart. */
export * as Policy from "./Policy.js"

/** Describe the inputs to a decision and the events or rejections it can produce. */
export * as Action from "./Action.js"
/** Submit player-authorized requests to a local or remote session. */
export * as Player from "./Player.js"
/** Declare a fact that scene rules can emit and policies can act on after confirmation. */
export * as Event from "./Event.js"
/** Describe the controls a scene reads each tick and bind them to physical devices at the host boundary. */
export * as Input from "./Input.js"
/** Name the reasons a scene can refuse a valid action and define the data returned to its sender. */
export * as Rejection from "./Rejection.js"
/** Define deterministic game rules, advance one tick and compose scene transitions. */
export * as Scene from "./Scene.js"
/** Choose a fixed simulation rate and convert elapsed time into whole steps and an interpolation fraction. */
export * as Tick from "./Tick.js"
/** Mount a view and switch the scoped session it displays. */
export * as Game from "./Game.js"
/** Compose immutable scenes, deterministic routes, preparation and policies. */
export * as Simulation from "./Simulation.js"
/** Open, restore or automatically drive a scoped execution of a simulation. */
export * as Session from "./Session.js"
/** Run an Effect when a match confirms an event. Use durable delivery for results that must survive a restart. */
export * as Policy from "./Policy.js"
/** Choose a scene transition in response to an event from a specific scene. */
export * as Route from "./Route.js"

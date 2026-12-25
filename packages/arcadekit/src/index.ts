/** Declare what one scene tells another, or itself. */
export * as Message from "./Message.js"
/** Name the members of a match and the seats of one machine. */
export * as Player from "./Player.js"
/** Declare what a player can do, with the default bindings, sample it into frames and rebind it. */
export * as Input from "./Input.js"
/** Declare what a scene is, give it deterministic logic and select the scenes below it. */
export * as Scene from "./Scene.js"
/** Declare what an entity does: its own state, the parts it needs, and its rule. */
export * as Behavior from "./ecs/Behavior.js"
/** Declare what an entity holds, such as where it is or how fast. A component has no rule. */
export * as Component from "./ecs/Component.js"
/** Declare a kind of entity from components and behaviors, with what only it does. */
export * as Entity from "./ecs/Entity.js"
/** Choose how one field of a component is stored. */
export * as Field from "./ecs/Field.js"
/** Select entities by what they have. */
export * as Query from "./ecs/Query.js"
/** Let one entity point at another. */
export * as Relation from "./ecs/Relation.js"
/** Declare one value for the whole world of a scene. */
export * as Resource from "./ecs/Resource.js"
/** Declare a rule about many entities at once. */
export * as System from "./ecs/System.js"
/** Look into the world of a scene, or make one without a scene. */
export * as World from "./ecs/World.js"
/** Choose a fixed simulation rate and convert elapsed time into whole steps and an interpolation fraction. */
export * as Tick from "./Tick.js"
/** Select a simulation from a local scene, or run one headless: on this machine, over a link or as a replay. */
export * as Session from "./Session.js"
/** Run an Effect once a match confirms what a scene emitted. Use an outbox for results that must survive a restart. */
export * as Policy from "./Policy.js"

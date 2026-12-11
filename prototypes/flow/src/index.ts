/**
 * A prototype of one convention, thrown away after it is read.
 *
 * What is pure stays inline. What needs the outside is a contract, and a
 * Layer implements it.
 *
 *   Aggregate, pure rules          World, an `App.define`
 *   Domain.Api, a published slice  Protocol
 *   Saga, a keyed run              Scene
 *   Policy, whenever X then Y      Game.Policy
 *   External system                a service a scene's Layer yields
 *   Domain.Model                   Game
 *   A host's view                  Look, and Host.canvas
 *
 * A scene file is schemas. A local scene has no Layer. A linked one gets
 * `toLayer`, and a test swaps the room for a fake. The look is the host's,
 * so a scene imports no renderer. An action in no protocol is internal.
 * A policy awaits the scene it starts: the game runs in one process, and
 * Alchemy's at-least-once delivery is not here. The runs fork into the
 * caller's scope. A layer's scope closes when its build returns, so the
 * host plays the game in the scope that outlives the handle.
 *
 * `@effect/ui/testing` already exports `Scene`, `Story` and `Play`. This
 * prototype keeps `Scene` so the sketch can be read as written.
 */
export * as Game from "./Game.ts";
export * as Host from "./Host.ts";
export * as Link from "./Link.ts";
export * as Look from "./Look.ts";
export * as Protocol from "./Protocol.ts";
export * as Scene from "./Scene.ts";

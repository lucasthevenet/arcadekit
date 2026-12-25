/** The world the derby is played in. A scene that lives here imports this file and nothing of the match. */
import { Schema } from "effect"
import { Message } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Physics2D } from "arcadekit/physics/2d"

export const physics = Physics2D.define({ gravity: { x: 0, y: 0 }, substeps: 2 })
export const space = World.define(physics)

/** Whatever can be hurt accepts this. Whoever hurts it does not ask what it is. */
export class Damage extends Message.make("Damage", { points: Schema.Int }) {}

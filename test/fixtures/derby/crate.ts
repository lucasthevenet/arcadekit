/** A crate lies where the match put it, moves when it is hit and breaks after enough damage. */
import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Body, Shape } from "arcadekit/physics/2d"
import { Damage, space } from "./space.ts"

export class Broken extends Message.make("Broken") {}

const body = Body.dynamic({ shape: Shape.box(1, 1), linearDamping: 2 })

export const Crate = Scene.simulation({
  name: "Crate",
  key: Schema.Int,
  props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  model: Schema.Struct({ health: Schema.Int }),
  within: space,
  parts: Body.parts,
  accepts: [Damage],
  emits: [Broken]
})

export const CrateLogic = Crate.logic({
  init: () => ({ health: 2 }),
  parts: ({ props }) => Body.at(body, props),
  on: {
    Damage($, { points }) {
      const health = $.model.health - points
      return health > 0 ? $.evolve({ health }) : $.emit(new Broken()).free()
    }
  }
})

/** A shell flies until it hits something or runs out. It knows nothing about what it can hit. */
import { Schema } from "effect"
import { Scene } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Damage, space } from "./space.ts"

const Muzzle = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, vx: Schema.Finite, vy: Schema.Finite })
const body = Body.dynamic({ shape: Shape.circle(0.1), ccd: true })

export const Shell = Scene.simulation({
  name: "Shell",
  key: Schema.Int,
  props: Muzzle,
  model: Schema.Struct({ left: Schema.Int }),
  within: space,
  parts: Body.parts,
  accepts: [Physics2D.Contact]
})

export const ShellLogic = Shell.logic({
  init: () => ({ left: 90 }),
  parts: ({ props }) => Body.at(body, props),
  on: {
    Contact: ($, { phase, b }) => phase === "begin" ? $.tell(b, new Damage({ points: 1 })).free() : $
  },
  step: $ => $.model.left === 0 ? $.free() : $.evolve({ left: left => left - 1 })
})

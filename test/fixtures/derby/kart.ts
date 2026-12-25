/** A kart: what drives it, what hurts it and what it fires, in one place. */
import { Schema } from "effect"
import { Input, Message, Player, Scene } from "arcadekit"
import { Body, Shape } from "arcadekit/physics/2d"
import { Shell } from "./shell.ts"
import { Damage, space } from "./space.ts"

export const Wheel = Input.actions("Wheel", {
  Steer: Input.axis([Input.keys("KeyD", "KeyA")]),
  Gas: Input.button([Input.key("KeyW")]),
  Fire: Input.button([Input.key("Space")])
})
export class Wrecked extends Message.make("Wrecked") {}

const body = Body.dynamic({ shape: Shape.box(1.6, 0.9), linearDamping: 1.5 })
const power = 14, turning = 2.6, muzzle = 1.3, speed = 18

export const Kart = Scene.simulation({
  name: "Kart",
  key: Player.Id,
  props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite }),
  model: Schema.Struct({ health: Schema.Int }),
  within: space,
  parts: Body.parts,
  input: Wheel,
  accepts: [Damage],
  emits: [Wrecked],
  shares: ({ model, parts: { pose } }) => ({ health: model.health, x: pose.x, y: pose.y })
})

export const KartLogic = Kart.logic({
  uses: [Shell],
  init: () => ({ health: 3 }),
  parts: ({ props }) => Body.at(body, props),
  on: {
    Fire($) {
      const { pose: { x, y, angle } } = $.parts, dx = Math.cos(angle), dy = Math.sin(angle)
      return $.spawn(Shell, { x: x + dx * muzzle, y: y + dy * muzzle, vx: dx * speed, vy: dy * speed })
    },
    Damage($, { points }) {
      const health = Math.max(0, $.model.health - points), next = $.evolve({ health })
      return health === 0 && $.model.health > 0 ? next.emit(new Wrecked()) : next
    }
  },
  step($) {
    const { angle } = $.parts.pose, push = $.input.Gas && $.model.health > 0 ? power * $.dt : 0
    return $.put({
      velocity: ({ x, y }) => ({
        x: x + Math.cos(angle) * push, y: y + Math.sin(angle) * push, angular: $.input.Steer * turning
      })
    })
  }
})

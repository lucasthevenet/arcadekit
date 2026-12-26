/** Players on foot and a cart. Whoever gets in owns the cart, and input follows the owner. */
import { Behavior, Entity, Field, Input, Message, Scene } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Position } from "./parts.ts"

export const Controls = Input.actions("Controls", {
  Go: Input.axis([Input.keys("KeyA", "KeyD")]),
  Use: Input.button([Input.key("KeyE")])
})

/** Goes where its owner wants. */
export const Steer = Behavior.make("Steer", {
  state: { speed: Field.f32(2) },
  write: [Position],
  input: { Go: Controls.Go },
  step: ({ state, position, input, dt }) => { position.x += input.Go * state.speed * dt }
})

/** Somebody on foot wants to get in. */
class Board extends Message.make("Board", { walker: Entity.Id, owner: Entity.Owner.schema }) {}

/** Takes whoever asks first. A cart that belongs to anyone is free, and nobody steers it. */
export const Seat = Behavior.make("Seat", {
  write: [Entity.Owner],
  accepts: [Board],
  on: {
    Board: ($, { walker, owner }) => {
      if ($.owner !== "anyone") return
      $.owner = owner
      $.attach(Steer, { speed: 8 })
      $.despawn(walker)
    }
  }
})

export const Walker = Entity.make("Walker", {
  has: [Position, Steer],
  input: { Use: Controls.Use },
  queries: { carts: { read: [Position], with: [Seat] } },
  sends: [Board],
  on: {
    Use: ({ entity, owner, position, queries, send }) => queries.carts.forEach(cart => {
      if (Vec2.distance(position, cart.position) <= 1) send(cart.entity, new Board({ walker: entity, owner }))
    })
  }
})

/** Lets its driver out where it stands. */
export const Door = Behavior.make("Door", {
  read: [Position],
  write: [Entity.Owner],
  input: { Use: Controls.Use },
  spawns: [Walker],
  on: {
    Use: $ => {
      if ($.owner === "anyone") return
      $.spawn(Walker, { owner: $.owner, position: $.position })
      $.owner = "anyone"
      $.detach(Steer)
    }
  }
})

export const Cart = Entity.make("Cart", { has: [Position, Seat, Door], can: [Steer] })

export const Yard = Scene.simulation({ name: "Yard", entities: [Cart, Walker] })
export const YardLogic = Yard.logic({
  init: ({ world, players }) => {
    world.spawn(Cart, { owner: "anyone", position: { x: 0, y: 0 } })
    players.forEach((owner, i) => world.spawn(Walker, { owner, position: { x: i, y: 1 } }))
  }
})

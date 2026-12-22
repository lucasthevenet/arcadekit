import { Bind, Controls } from "../../api/index.ts"

export class Helm extends Controls.Service<Helm>()("Helm", {
  steer: Controls.axis({ steps: 64 }),
  throttle: Controls.axis({ steps: 64 }),
  boost: Controls.trigger(),
  inventory: Controls.trigger()
}) {}

const pad = {
  steer: Bind.padAxis("LeftX"),
  throttle: Bind.padValue("RightTrigger"),
  boost: Bind.pad("West"),
  inventory: Bind.pad("North")
}

export const HelmBindings = Helm.layer([
  {
    steer: Bind.strongest(Bind.keys("KeyA", "KeyD"), pad.steer),
    throttle: Bind.strongest(Bind.keys("KeyS", "KeyW"), pad.throttle),
    boost: Bind.any(Bind.key("Space"), pad.boost),
    inventory: Bind.any(Bind.key("KeyE"), pad.inventory)
  },
  {
    steer: Bind.keys("ArrowLeft", "ArrowRight"),
    throttle: Bind.keys("ArrowDown", "ArrowUp"),
    boost: Bind.key("Enter"),
    inventory: Bind.key("Slash")
  },
  pad,
  pad
])

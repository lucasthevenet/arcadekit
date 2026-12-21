import { Course } from "../course/contract.ts"
import { Boat, LapCompleted } from "./contract.ts"
import { Inventory, InventoryLogic } from "./inventory.ts"

export const BoatLogic = Boat.logic({
  uses: [Course, Inventory.optional],
  init: $ => ({
    x: 400, y: $.props.lane * 40, heading: Math.PI / 2, speed: 0, buoy: 1, lap: 0, boost: 0, items: ["fuel", "anchor"], open: false
  }),
  children: ({ model }) => [model.open && InventoryLogic.of({ items: model.items })],
  press: {
    boost: $ => $.evolve({ boost: 45 }),
    inventory: $ => $.evolve({ open: open => !open })
  },
  on: {
    Inventory: {
      Used: ($, { slot }) => $.evolve({
        items: items => items.filter((_, i) => i !== slot),
        boost: boost => $.model.items[slot] === "fuel" ? 120 : boost,
        speed: speed => $.model.items[slot] === "anchor" ? 0 : speed
      })
    }
  },
  step: $ => {
    const { x, y, buoy, lap, boost } = $.model
    const course = $.read(Course)
    const next = course.buoys[buoy]!
    const heading = $.model.heading + $.input.steer * 2.5 * $.dt
    const speed = $.model.speed * 0.98 + $.input.throttle * (boost > 0 ? 12 : 6)
    const moved = $.evolve({
      heading, speed, boost: Math.max(0, boost - 1),
      x: x + Math.cos(heading) * speed * $.dt, y: y + Math.sin(heading) * speed * $.dt
    })
    if (Math.hypot(next.x - x, next.y - y) > 40) return moved
    const rounded = moved.evolve({ buoy: (buoy + 1) % course.buoys.length })
    return buoy === 0 ? rounded.evolve({ lap: lap + 1 }).emit(new LapCompleted({ lap: lap + 1 })) : rounded
  }
})

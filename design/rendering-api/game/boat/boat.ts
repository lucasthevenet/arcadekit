import { Browser, Scene } from "../../api/index.ts"
import { Course } from "../course/contract.ts"
import { Inventory } from "../inventory/contract.ts"
import { InventoryLogic, InventoryView } from "../inventory/inventory.ts"
import { Boat, LapCompleted } from "./contract.ts"

export const BoatLogic = Boat.logic({
  uses: [Boat, Course, Scene.optional(Inventory)],
  children: ({ model }) => ({ bag: model.bag && Scene.child(InventoryLogic) }),
  init: $ => ({ x: 10, y: 10 + $.props.lane * 8, heading: 0, speed: 0, rounded: 0, boost: 0, bag: false }),
  update: { TapBoost: $ => $.evolve({ boost: 45 }) },
  press: {
    boost: $ => $.evolve({ boost: 45 }),
    inventory: $ => $.evolve({ bag: open => !open })
  },
  on: {
    Inventory: {
      Used: ($, { item }) => item === "Turbo" ? $.evolve({ boost: 180, bag: false }) : $.evolve({ bag: false }),
      Closed: $ => $.evolve({ bag: false })
    }
  },
  step: $ => {
    const course = $.get(Course)
    const { x, y, boost, rounded } = $.model
    const heading = $.model.heading + $.input.steer * 2 * $.dt
    // `Boat` seen from a boat is its rivals. Sailing in a wake is faster.
    const drafting = [...$.all(Boat).values()].some(rival => Math.hypot(rival.x - x, rival.y - y) < 3)
    const speed = Math.max(0, $.input.throttle) * (boost > 0 ? 24 : 12) * (drafting ? 1.1 : 1)
    const buoy = course.next(rounded)
    const reached = Math.hypot(buoy.x - x, buoy.y - y) < 4
    const next = $.evolve({
      heading, speed,
      x: x + Math.cos(heading) * speed * $.dt,
      y: y + Math.sin(heading) * speed * $.dt,
      boost: Math.max(0, boost - 1),
      rounded: reached ? rounded + 1 : rounded
    })
    const lap = course.lapOf(rounded + 1)
    return reached && lap > course.lapOf(rounded) ? next.emit(new LapCompleted({ lap })) : next
  }
})

export const BoatView = Browser.scene(BoatLogic).make({
  view: (h, model) => h.div
    .style({ left: `${model.x}%`, top: `${model.y}%`, rotate: `${model.heading}rad` })
    .children("⛵", h.children.bag(InventoryView))
})

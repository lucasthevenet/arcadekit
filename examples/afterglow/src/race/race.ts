/**
 * One race: eight craft, one road and a number of laps.
 *
 * The world holds the craft and the systems move them. The scene around it lines them up, runs the starting signal and
 * keeps the board, which is what the game, the sound and the instruments read. Only the stage reads the world itself.
 */
import { Schema } from "effect"
import { Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Flight } from "../controls.ts"
import { CourseId } from "../track/index.ts"
import { boardOf, Standing } from "./board.ts"
import { Before, Circuit, Craft, Crafts, Helm, Hull, Log, Motion, Pilot, Place, Reactor } from "./craft.ts"
import { Bumped, Counted, Finished, Flamedout, Kicked, Lapped, Struck } from "./events.ts"
import { lights, ticksPerSecond } from "./handling.ts"
import { contact } from "./systems/contact.ts"
import { flight } from "./systems/flight.ts"
import { pilots } from "./systems/pilots.ts"
import { reactors } from "./systems/reactor.ts"
import { Timing } from "./systems/timing.ts"

export const fieldSize = 8
/** The craft of whoever sits at this machine. It starts at the back, so there is a field to fly through. */
export const player = 0

export const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({
    course: CourseId,
    laps: Schema.Int,
    /** Leave every craft to the autopilot, as the title screen does. */
    demo: Schema.Boolean
  }),
  model: Schema.Struct({ board: Schema.Array(Standing) }),
  world: World.define({
    components: [Place, Before, Motion, Helm, Pilot, Reactor, Hull, Log],
    resources: [Circuit],
    systems: [...flight, ...pilots, ...reactors, ...contact, Timing]
  }),
  input: Flight,
  emits: [Counted, Kicked, Struck, Bumped, Flamedout, Lapped, Finished],
  shares: ({ model, props }) => ({ ...props, board: model.board }),
  invariants: {
    OnePlaceEach: ({ model }) => new Set(model.board.map(({ rank }) => rank)).size === fieldSize,
    EnergyInRange: ({ model }) => model.board.every(({ energy }) => energy >= 0 && energy <= 1)
  }
})

/** Seconds since the lights went out, below 0 while the craft wait on the grid. */
export const clockAt = (tick: number) => (tick - lights) / ticksPerSecond

/** Two staggered columns behind the line, each slot 15 metres behind the one before. */
const gridSlot = (slot: number) => ({ distance: -14 - slot * 15, offset: slot % 2 ? 6 : -6 })

function lineUp(seated: boolean, random: () => number) {
  return Array.from({ length: fieldSize }, (_, craft) => {
    const place = gridSlot(craft === player ? fieldSize - 1 : craft - 1)
    return {
      place,
      before: place,
      motion: { speed: 0, slide: 0 },
      helm: { steer: 0, throttle: 0, airbrake: 0, burn: 0 },
      pilot: {
        craft,
        seat: seated && craft === player ? 0 : -1,
        // The front of the grid is a little quicker, so the last rivals are the hardest to catch.
        pace: 0.985 - craft * 0.007 + random() * 0.01,
        lane: (random() - 0.5) * 9
      },
      reactor: { energy: 0.6 + random() * 0.3, heat: 0, kick: 0, draft: 0, spent: 0 },
      hull: { scrape: 0 },
      log: { lap: 0, since: 0, last: 0, best: 0, finish: 0 }
    }
  })
}

export const RaceLogic = Race.logic({
  init({ props, random, world }) {
    world.setResource(Circuit, { course: props.course, laps: props.laps })
    const field = lineUp(!props.demo, random)
    for (const craft of field) world.spawn(Craft, craft)
    return { board: boardOf(field) }
  },

  step($) {
    const now = $.evolve({ board: boardOf($.world.rows(Crafts)) })
    const left = (lights - $.tick) / ticksPerSecond
    return left >= 0 && left <= 3 && Number.isInteger(left) ? now.emit(new Counted({ left })) : now
  }
})

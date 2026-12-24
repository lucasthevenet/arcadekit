/** What a craft is made of. One plain column per number, so a tick is a walk over a few small arrays. */
import { Schema } from "effect"
import { Component, Field, Prefab, Query, Resource, System } from "arcadekit/ecs"
import { CourseId } from "../track/course.ts"
import { lights } from "./handling.ts"

/** Where a craft is on the road. `distance` keeps counting over the laps and starts below zero, behind the line. */
export const Place = Component.struct("Place", { distance: Field.f64(), offset: Field.f64() })
/** Where it was a tick ago. Rules use it to see what was crossed and views to draw between two ticks. */
export const Before = Component.struct("Before", { distance: Field.f64(), offset: Field.f64() })
/** `speed` runs along the craft's own path and `slide` across the road, in metres per second. */
export const Motion = Component.struct("Motion", { speed: Field.f64(), slide: Field.f64() })

/** What the pilot asks for this tick. Rules read this and never a control, so a person and an autopilot fly alike. */
export const Helm = Component.struct("Helm", {
  steer: Field.f64(), throttle: Field.f64(), airbrake: Field.f64(), burn: Field.u8()
})
/** Who flies. `seat` is a slot of the match, or -1 for the autopilot, which has its own pace and favourite lane. */
export const Pilot = Component.struct("Pilot", {
  craft: Field.u8(), seat: Field.i8(), pace: Field.f64(), lane: Field.f64()
})

/** `heat`, `kick` and `draft` run from 0 to 1 and say how much burning, a pad and a wake help right now. */
export const Reactor = Component.struct("Reactor", {
  energy: Field.f64(), heat: Field.f64(), kick: Field.f64(), draft: Field.f64(), spent: Field.u8()
})
/** Glowing metal after touching a rail: -1 on the left, 1 on the right, fading to 0. */
export const Hull = Component.struct("Hull", { scrape: Field.f64() })

/** The timekeeper's page for one craft, in seconds. `finish` stays 0 until the flag. */
export const Log = Component.struct("Log", {
  lap: Field.u8(), since: Field.f64(), last: Field.f64(), best: Field.f64(), finish: Field.f64()
})

export const Craft = Prefab.make("Craft", {
  place: Place, before: Before, motion: Motion, helm: Helm, pilot: Pilot, reactor: Reactor, hull: Hull, log: Log
})

/** Everything there is to know about each craft, in order of craft number. */
export const Crafts = Query.make({
  read: { place: Place, before: Before, motion: Motion, helm: Helm, pilot: Pilot, reactor: Reactor, hull: Hull, log: Log }
})

/** The road is far too big to keep in the state of a race, so the state names it. */
export const Circuit = Resource.make(
  "Circuit", Schema.Struct({ course: CourseId, laps: Schema.Int }), () => ({ course: "halcyon" as const, laps: 3 })
)

/** Run a system only once the lights are out. */
export const racing = System.when(({ tick }) => tick > lights)

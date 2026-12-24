/** The two courses, in metres. The highest clouds reach a `y` of about 4. */
import { Vec3 } from "arcadekit/math"
import { type Course, type CourseId, corkscrew, helix, knot, loop } from "./course.ts"

/** Dusk. Wide and fast, with a long dive to the clouds, a loop and a corkscrew. */
const halcyon: Course = {
  id: "halcyon",
  name: "Halcyon Reach",
  knots: [
    knot(0, 90, 160, 34),
    knot(0, 90, 0, 34),
    knot(0, 90, -160, 34),
    knot(20, 92, -330, 32),
    knot(110, 100, -480, 30),
    knot(270, 116, -560, 30),
    knot(440, 126, -540, 30),
    knot(580, 118, -440, 30),
    knot(650, 92, -280, 30),
    knot(720, 58, -120, 30),
    knot(860, 34, -10, 30),
    knot(1040, 30, 40, 32),
    ...loop(1230, 30, 60, 98, 85, 52, 32),
    knot(1420, 36, 150, 30),
    knot(1560, 52, 230, 30),
    knot(1610, 72, 390, 28),
    knot(1520, 90, 530, 28),
    knot(1350, 100, 590, 28),
    knot(1170, 100, 560, 30),
    ...corkscrew(Vec3.make(1010, 104, 540), Vec3.make(650, 120, 560), 30),
    knot(500, 124, 600, 30),
    knot(370, 126, 700, 30),
    knot(220, 118, 760, 30),
    knot(80, 106, 700, 30),
    knot(10, 96, 560, 32),
    knot(0, 91, 400, 34),
    knot(0, 90, 280, 34)
  ],
  pads: [
    { knot: 3.4, offset: 6 },
    { knot: 11.5, offset: 0 },
    { knot: 23.4, offset: -5 },
    { knot: 27.3, offset: 5 },
    { knot: 37.5, offset: 6 }
  ],
  chargers: [{ along: [0.2, 1.2], offset: -10 }, { along: [21.2, 22.2], offset: 8 }],
  tunnels: [[8.2, 10.6]],
  halos: [2, 22.5, 40.5]
}

/** Night. Narrow and restless, with a long tunnel, a loop and a spiral that climbs back out of the clouds. */
const umbra: Course = {
  id: "umbra",
  name: "Umbra Spiral",
  knots: [
    knot(300, 110, 170, 30),
    knot(300, 110, 20, 30),
    knot(300, 110, -130, 30),
    knot(256, 108, -280, 28),
    knot(318, 104, -420, 28),
    knot(270, 98, -550, 28),
    knot(160, 90, -650, 28),
    knot(10, 80, -690, 28),
    knot(-130, 66, -640, 28),
    knot(-250, 52, -570, 28),
    knot(-365, 42, -475, 28),
    knot(-410, 34, -340, 28),
    knot(-404, 30, -180, 28),
    ...loop(-400, 30, -20, 180, 78, 48, 28),
    knot(-450, 32, 130, 28),
    ...helix(-450, 38, 290, 180, 125, -450, 92, 28),
    ...corkscrew(Vec3.make(-160, 132, 415), Vec3.make(150, 122, 415), 28),
    knot(245, 118, 385, 28),
    knot(298, 112, 290, 30)
  ],
  pads: [
    { knot: 3.5, offset: -5 },
    { knot: 6.6, offset: 5 },
    { knot: 12.3, offset: 0 },
    { knot: 22.4, offset: 5 },
    { knot: 30, offset: -6 }
  ],
  chargers: [{ along: [1.2, 2.2], offset: 8 }, { along: [25, 27], offset: -8 }],
  tunnels: [[8.6, 11.8], [35, 36.4]],
  halos: [2.5, 13, 43]
}

export const courses: Readonly<Record<CourseId, Course>> = { halcyon, umbra }

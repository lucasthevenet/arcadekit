import { describe, expect, it } from "@effect/vitest"
import { courseIds, courses } from "../src/road/courses.ts"
import { ground } from "../src/road/ground.ts"
import { halfWidth, place } from "../src/road/road.ts"
import { chase } from "../src/world/camera.ts"
import { toppling } from "../src/world/markers.ts"
import { add, Kind, scale, stride, sub, unit, type Vec } from "../src/world/mesh.ts"
import { bars } from "../src/world/rider/bars.ts"
import { beside } from "../src/world/rider/beside.ts"
import { lumpsOf } from "../src/world/rider/hull.ts"
import type { Skeleton } from "../src/world/rider/pose.ts"
import { around, nearest, type Solid } from "../src/world/rider/solids.ts"
import type { SceneState } from "../src/world/scene.ts"
import { themes } from "../src/world/themes.ts"
import { fenceStep, verge } from "../src/world/verge.ts"
import { deepest, watch, type Fall } from "./falls.ts"

const out = new Float64Array(3)
/** Metres from a place to the nearest of some solids, below 0 inside one. */
const room = (solids: readonly Solid[], [x, y, z]: Vec) => Math.min(...solids.map(solid => nearest(solid, x, y, z, out, 0)))

describe.each(courseIds)("beside the road of the %s", id => {
  const course = courses[id]
  const { road } = course
  const land = ground(course)
  const site = { course, ground: land, verge: verge(course, themes[id].roadside) }
  const growth = themes[id].plants(site)
  const rocks = themes[id].rocks?.(site) ?? []
  const near = beside(site, growth, rocks)

  it("what is low and sways gives way before a rider who fell, and no tree does", () => {
    for (const { label, detail, copies } of growth) {
      const levels = detail.map(({ mesh: { vertices } }) => {
        const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
        return Array.from({ length: vertices.byteLength / stride }, (_, i) => ({
          high: data.getFloat32(i * stride + 4, true),
          sways: data.getUint8(i * stride + 25) > 0,
          gives: data.getUint8(i * stride + 27) > 7
        }))
      })
      const [near] = levels
      const tall = Math.max(...near!.map(p => p.high)) * Math.max(...copies.map(({ y }) => y[1]))
      const low = tall < 3 && near!.some(p => p.sways)
      expect([...new Set(levels.flat().map(p => p.gives))], label).toEqual([low])
    }
  })

  it("stone is as solid as it looks", () => {
    /** Points of what is drawn that a body could reach, and those of them that it could go through. */
    let [reached, open] = [0, 0]
    const over = ([x, y, z]: Vec) => y - land.height(x, z)
    const look = (points: readonly Vec[]) => {
      // Nobody runs into a pebble.
      if (!points.some(p => over(p) > 0.3)) return
      for (const p of points) {
        const { s, u } = land.near(p[0], p[2])
        const high = Math.min(over(p), p[1] - road.at(s).y)
        if (Math.abs(u) > 12 || high < 0.1 || high > 1.8) continue
        reached++
        if (room(near(p), p) > 0.02) open++
      }
    }
    for (const { vertices } of rocks) {
      const data = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4)
      look(Array.from({ length: data.length / 184 }, (_, i): Vec => [data[i * 184]!, data[i * 184 + 1]!, data[i * 184 + 2]!]))
    }
    for (const { detail, copies } of growth) {
      const { vertices } = detail[0]!.mesh
      const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
      if (data.getUint8(27) !== Kind.rock) continue
      for (const { at, x, y, z } of copies) {
        look(Array.from({ length: vertices.byteLength / stride / 7 }, (_, i): Vec => {
          const [a, b, c] = [0, 4, 8].map(k => data.getFloat32(i * stride * 7 + k, true)) as [number, number, number]
          return add(at, add(scale(x, a), add(scale(y, b), scale(z, c))))
        }))
      }
    }
    if (id !== "forest") expect(reached).toBeGreaterThan(300)
    expect(open).toBeLessThanOrEqual(0.01 * reached)
  })

  // Only there trunks are thick and stand on slopes, where one sees their roots.
  if (id === "forest") it("the foot of a trunk is solid wherever it shows", () => {
    let [reached, open] = [0, 0]
    for (const crowd of growth.filter(crowd => lumpsOf(crowd, land).length > 0)) {
      const { vertices } = crowd.detail[0]!.mesh
      const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
      const foot = Array.from({ length: vertices.byteLength / stride }, (_, i) => i * stride)
        .filter(at => data.getUint8(at + 27) === Kind.bark)
        .map(at => [0, 4, 8].map(k => data.getFloat32(at + k, true)) as [number, number, number])
        .filter(([, y]) => y < 0.45)
      for (const { at, x, y, z } of crowd.copies) for (const [a, b, c] of foot) {
        const p = add(at, add(scale(x, a), add(scale(y, b), scale(z, c))))
        const high = p[1] - land.height(p[0], p[2])
        if (Math.abs(land.near(p[0], p[2]).u) > 12 || high < 0.1 || high > 1) continue
        reached++
        if (room(near(p), p) > 0.05) open++
      }
    }
    expect(reached).toBeGreaterThan(10000)
    expect(open).toBe(0)
  })

  it("everything that people have put up is solid where it stands", () => {
    const { signs, poles, fences, pennants, gate } = site.verge
    const posts = [
      ...signs, ...poles, ...pennants, ...[-1, 1].map(side => ({ s: gate.s, u: side * gate.u })),
      ...fences.map(({ stretch: [start], u }) => ({ s: start + fenceStep, u }))
    ]
    for (const { s, u } of posts) {
      const [x, , z] = place(road, s, u)
      const at: Vec = [x, land.height(x, z) + 1, z]
      expect(room(near(at), at), `${s} ${u}`).toBeLessThan(0)
    }
    // The board of a chevron is broad: 25 cm beside its post there is still something.
    for (const { s, u, turn } of signs.filter(({ kind }) => kind === "chevron")) {
      const [x, , z] = place(road, s, u)
      const angle = road.at(s).heading + turn
      const at: Vec = [x + 0.25 * Math.cos(angle), land.height(x, z) + 1.35, z + 0.25 * Math.sin(angle)]
      expect(room(near(at), at), `${s} ${u}`).toBeLessThan(0.06)
    }
  })

  it("nothing on the asphalt holds a body that the ride goes through", () => {
    let least = Infinity
    for (let s = 20; s < road.length - 20; s += 0.1) {
      for (const side of [-1, 1]) {
        const edge = place(road, s, side * (halfWidth - 0.1), 0.4)
        least = Math.min(least, room(near(edge), edge))
      }
    }
    expect(least).toBeGreaterThan(0.25)
  })

  /** The first thing after `from` that a body can hit which leaves the road. */
  const thing = (from: number, side: number) =>
    Array.from({ length: 25 }, (_, i) => near(place(road, from + i * 4, side * 6.5))).flat().map(solid => {
      const [[x, , z]] = around(solid)
      return land.near(x, z)
    }).find(({ s, u }) => s > from && u * side > 4.5 && u * side < 7.5)

  it.each([
    ["left", -1], ["right", 1]
  ])("nobody who falls to the %s ends in a thing or goes through it, and the camera stays out of it too", (_, side) => {
    let hits = 0
    for (let i = side < 0 ? 0 : 1; i < 8; i += 2) {
      const { s, u } = thing(150 + (i * (course.finish - 250)) / 7, side)!
      const [ahead, v] = [4 + (i % 4), 14 + ((i * 5) % 11)]
      const fall: Fall = {
        cause: "edge", s: s - ahead, u: side * 3.9, v, vu: (v * (u - side * 3.9)) / ahead, tuck: i % 3 ? 0.8 : 0.2,
        solids: (_, ...places) => near(...places)
      }
      const camera = chase({ height: land.height, near })
      const rider = {
        s: fall.s, u: side * 3.9, v: 18, vu: 0, steer: 0, tuck: 0, slide: 0, side, carve: 0, strain: 0, sway: 0,
        fallen: null, cause: null, finished: null
      } as const
      const state: SceneState = { course, ride: "one", player: rider, rival: null, cars: [], props: [], works: null, pace: 1 }
      camera.follow(course, state, null, 1 / 60, true, 16 / 9)
      let past: Vec | undefined
      let hit = false
      /** How near the camera comes to things and to the land. */
      let [free, high] = [Infinity, Infinity]
      const seen = watch(course, land, fall, 60, 4, (bones, time) => {
        const [at] = bones.places
        hit ||= deepest(bones, near(at!))[0] > -0.02
        const way = past ? unit(add(sub(at!, past), [1e-6, 0, 0])) : unit([1, 0, 0])
        past = at
        const fallen = { ...rider, fallen: time, cause: "edge" } as const
        const { eye } = camera.follow(course, { ...state, player: fallen }, { at: at!, way }, 1 / 60, false, 16 / 9)
        // It comes from the road, where it may be close to a post.
        if (time > 0.3) free = Math.min(free, room(near(eye), eye))
        high = Math.min(high, eye[1] - land.height(eye[0], eye[2]))
      })
      if (hit) hits++
      expect(free, `camera at ${fall.s}`).toBeGreaterThan(0.1)
      expect(high, `camera at ${fall.s}`).toBeGreaterThan(0.2)
      expect(seen.gap, `${fall.s}`).toBeLessThan(0.005)
      expect(seen.pressed[0], `${fall.s} ${seen.pressed[1]}`).toBeLessThan(0.08)
      expect(deepest(seen.last, near(seen.last.places[0]!))[0], `${fall.s}`).toBeLessThan(0.03)
      // Down a steep shore he slides on.
      const { u: lies } = land.near(seen.end[0], seen.end[2])
      if (Math.abs(lies) < 15) expect(seen.rested, `${fall.s}`).toBeLessThan(3.6)
    }
    expect(hits).toBeGreaterThan(1)
  })

  it("a white post falls over when a body hits it, and stands again in the next ride", () => {
    const posts = toppling(site)
    const { s, u } = site.verge.reflectors[4]!
    const from = s - 4
    const leaning = () => posts.around(s).filter(({ y }) => y[1] < 0.9)
    const limbs = new Float32Array(16 * 8)
    const pictures: Skeleton[] = []
    const side = Math.sign(u)
    // He slides along the edge, right where the posts are.
    const [v, vu] = [18, side * 0.6]
    watch(course, land, { cause: "edge", s: from, u: u - side * 0.2, v, vu, tuck: 0.9 }, 60, 3, bones => pictures.push(bones))
    pictures.forEach((bones, i) => {
      bars(bones, limbs, 0)
      posts.step(limbs, 1 / 60, i === 0)
    })
    expect(leaning().length).toBeGreaterThan(0)
    const { heading } = road.at(s)
    for (const { y } of leaning()) {
      expect(y[1]).toBeLessThan(0.4)
      // It lies the way he went.
      expect(y[0] * Math.sin(heading) - y[2] * Math.cos(heading)).toBeGreaterThan(0.6)
    }
    posts.step(limbs, 1 / 60, true)
    expect(leaning()).toEqual([])
  })
})

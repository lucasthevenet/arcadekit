import { expect, it } from "@effect/vitest"
import { DirectionalLight, Euler, Group, PerspectiveCamera, Scene, Vector3 } from "three"
import { laps, length } from "../src/race/course.ts"
import { paradeCamera, raceCamera } from "../src/world/camera.ts"
import { sunlight } from "../src/world/lighting.ts"
import { paradeFlight, paradeRival } from "../src/world/parade.ts"
import { frame } from "../src/world/track.ts"

const grid = frame(0)
const shot = {
  d: 0,
  x: 0,
  speed: 0,
  boost: 0,
  lean: 0,
  time: 0,
  narrow: false,
  reducedMotion: false
}

it("settles before launch and skips the sweep and lean with reduced motion", () => {
  const chase = raceCamera(grid, shot)
  expect(raceCamera(grid, { ...shot, time: -3 })).not.toEqual(chase)
  expect(raceCamera(grid, { ...shot, time: -0.3 })).toEqual(chase)
  expect(raceCamera(grid, { ...shot, lean: 1 }).rotation).not.toEqual(chase.rotation)
  expect(raceCamera(grid, { ...shot, time: -3, reducedMotion: true, lean: 1 })).toEqual(chase)
})

it("keeps the pilot and both wingtips in frame during the countdown", () => {
  for (const aspect of [390 / 844, 16 / 9]) {
    const camera = new PerspectiveCamera(57, aspect)
    for (let tick = -180; tick <= 0; tick += 6) {
      const pose = raceCamera(grid, { ...shot, time: tick / 60, narrow: aspect < 1 })
      camera.position.copy(pose.eye)
      camera.quaternion.copy(pose.rotation)
      camera.fov = pose.fov
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      for (const x of [-2, 0, 2]) {
        const projected = grid.at(x, 1.06).project(camera)
        expect(Math.max(Math.abs(projected.x), Math.abs(projected.y))).toBeLessThan(1)
        expect(projected.z).toBeLessThan(1)
      }
    }
  }
})

it("aims the shadow camera when the race view groups its light", () => {
  const scene = new Scene()
  const sun = new DirectionalLight()
  scene.add(new Group().add(sun))
  const key = sunlight()
  const track = frame(840)
  sun.position.fromArray(key.follow(track, 2048))
  key.aim(scene)
  const ahead = track.origin.clone().addScaledVector(track.forward, 37)
  expect(sun.target.position.distanceTo(ahead)).toBeLessThan(0.1)
})

const finished = {
  distance: laps * length,
  x: -8,
  speed: 110,
  lean: 0.4,
  kick: 1,
  charge: 0,
  boost: 20,
  hit: 3,
  splits: [1510, 1470, 1500],
  finished: true
}

it("coasts beyond the finish and keeps the field moving with the pilot", () => {
  const rival = { ...finished, distance: finished.distance + 90 }
  const start = paradeFlight(finished, 0)
  expect(start).toMatchObject({ distance: finished.distance, x: finished.x, kick: 0, boost: 0, hit: 0 })
  const lap = paradeFlight(finished, 90)
  expect(lap.distance).toBeGreaterThan(finished.distance + length)
  expect(lap.speed).toBeGreaterThan(0)
  expect(lap.speed).toBeLessThan(start.speed)
  expect(paradeRival(rival, lap).distance - lap.distance).toBeCloseTo(90)
})

it("pulls back during the flyover and keeps a steady follow distance with reduced motion", () => {
  function offset(metres: number, reduced: boolean) {
    const distance = finished.distance + metres
    const road = frame(distance)
    const { eye } = paradeCamera(distance, 0, 1280, 720, reduced)
    return eye.sub(road.origin).applyQuaternion(road.rotation.invert())
  }
  const near = offset(0, false)
  const wide = offset(250, false)
  expect(wide.length() - near.length()).toBeGreaterThan(3)
  expect(near.x).toBeLessThan(0)
  expect(wide.x).toBeGreaterThan(0)
  expect(offset(0, true).distanceTo(offset(250, true))).toBeLessThan(0.001)
})

it("holds the pilot clear of the results panel and the eye below the gates for a lap", () => {
  const hull = [new Vector3(0, 0, -2.77)]
  for (const side of [-1, 1]) {
    hull.push(new Vector3(side * 1.1, 0, -2.62), new Vector3(side * 2, 0.94, 2.34), new Vector3(side, -0.5, 2.69))
  }
  const screens = [
    [390, 844],
    [800, 1000],
    [810, 1000],
    [844, 390],
    [1280, 720],
    [2520, 1080]
  ] as const
  for (const [width, height] of screens) {
    const aspect = width / height
    const camera = new PerspectiveCamera(57, aspect)
    const portrait = aspect <= 4 / 5
    const compact = !portrait && width <= 880
    for (let seconds = 0; seconds < 90; seconds++) {
      const { distance, x, lean } = paradeFlight(finished, seconds)
      const road = frame(distance)
      const view = paradeCamera(distance, x, width, height)
      camera.position.copy(view.eye)
      camera.quaternion.copy(view.rotation)
      camera.fov = view.fov
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      const offset = view.eye.clone().sub(road.origin)
      expect(offset.dot(road.up)).toBeLessThan(8.9)
      expect(Math.abs(offset.dot(road.right))).toBeLessThan(10)
      const pilot = road.at(x, 1.06)
      const projected = pilot.clone().project(camera)
      expect((1 + projected.x) / 2).toBeCloseTo(portrait ? 0.5 : compact ? 0.69 : 0.66)
      expect((1 - projected.y) / 2).toBeCloseTo(portrait ? 0.26 : 0.5)
      const bank = new Euler(0, -lean * 0.18, -lean * 0.38)
      for (const point of hull) {
        const p = point.clone().applyEuler(bank).applyQuaternion(road.rotation).add(pilot).project(camera)
        expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(1)
        if (portrait) expect((1 - p.y) / 2).toBeLessThan(0.46)
        else expect((1 + p.x) / 2).toBeGreaterThan(compact ? 0.47 : 0.42)
      }
    }
  }
})

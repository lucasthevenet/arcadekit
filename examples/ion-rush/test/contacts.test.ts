import { expect, it } from "@effect/vitest"
import { gap, impactTicks, limit, resolveContacts, type Contact } from "../src/race/contacts.ts"
import { length } from "../src/race/course.ts"

const dt = 1 / 60
const ship = (x: number, distance: number, speed = 100) => ({ x, distance, speed, kick: 0 })

it("transfers a rear impact across the start line without changing lap order", () => {
  // The faster pilot is a lap ahead in the standings but physically behind.
  const previous = [ship(0, length - 3, 150), ship(0, 3, 60)]
  const next = previous.map(r => ({ ...r, distance: r.distance + r.speed * dt }))
  const contacts = resolveContacts(previous, next, [], dt)
  const [behind, ahead] = next
  expect(gap(behind!.distance, ahead!.distance)).toBeCloseTo(5.4)
  expect(behind!.distance).toBeGreaterThan(previous[0]!.distance)
  expect(behind!.distance).toBeGreaterThan(ahead!.distance)
  expect(behind!.speed).toBeLessThan(ahead!.speed)
  expect(behind!.speed + ahead!.speed).toBeCloseTo(210)
  expect(contacts).toMatchObject([{ a: 0, b: 1, ticks: impactTicks, offsetX: 0 }])
  expect(contacts[0]!.offsetD).toBeCloseTo(2.7)
})

it("lets two rivals exchange side impulses without hitting a nearby player", () => {
  const previous = [ship(-7, 10), ship(0, 10), ship(4.1, 10)]
  const next = [ship(-7, 12), ship(0.3, 12), ship(4, 12)]
  const contacts = resolveContacts(previous, next, [], dt)
  expect(contacts).toMatchObject([{ a: 1, b: 2, offsetX: 2, offsetD: 0 }])
  expect(next[0]).toEqual(ship(-7, 12))
  expect(next[2]!.x - next[1]!.x).toBeCloseTo(4)
  expect(next[1]!.kick).toBeLessThan(0)
  expect(next[2]!.kick).toBe(-next[1]!.kick)
  expect(next.map(r => r.speed)).toEqual([100, 100, 100])
})

it("holds both ships inside the rail and emits one burst for a sustained scrape", () => {
  const previous = [ship(limit - 4, 0), ship(limit, 0)]
  let contacts: Contact[] = []
  let bursts = 0
  for (let i = 0; i < 2 * impactTicks; i++) {
    const next = [ship(limit - 3.8, 1), ship(limit, 1)]
    contacts = resolveContacts(previous, next, contacts, dt)
    if (contacts[0]?.ticks === impactTicks) bursts++
    expect(next.map(r => r.x)).toEqual([limit - 4, limit])
  }
  expect(bursts).toBe(1)
  expect(resolveContacts(previous, [ship(0, 2), ship(limit, 2)], contacts, dt)).toEqual([])
})

it("keeps a clean overtake clear of the rounded hull tips", () => {
  const previous = [ship(-2, 0, 155), ship(1.9, 4, 60)]
  const next = [ship(-2, 2.5, 155), ship(1.9, 5, 60)]
  const expected = structuredClone(next)
  expect(resolveContacts(previous, next, [], dt)).toEqual([])
  expect(next).toEqual(expected)
})

it("propagates a rear impact through a three-ship pack", () => {
  const previous = [ship(0, 0, 150), ship(0, 5.5, 60), ship(0, 11, 60)]
  const next = previous.map(r => ({ ...r, distance: r.distance + r.speed * dt }))
  const contacts = resolveContacts(previous, next, [], dt)
  expect(contacts.map(c => [c.a, c.b])).toEqual([
    [0, 1],
    [1, 2]
  ])
  expect(next[2]!.speed).toBeGreaterThan(previous[2]!.speed)
  for (let i = 1; i < next.length; i++) {
    expect(next[i]!.distance - next[i - 1]!.distance).toBeCloseTo(5.4, 5)
  }
})

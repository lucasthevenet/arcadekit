import { Input } from "arcadekit"

export function response(deadZone: number) {
  const steer = Input.analog(Input.gamepadAxis("LeftX"), { deadZone, curve: 1.4, quantize: 64 })
  const controller = Input.controller(Input.layout({ steer: Input.axis() }), { bindings: { steer } })
  const sample = (stick: number) => controller.sample([{ axes: [stick], buttons: [] }]).input.steer
  const points = Array.from({ length: 201 }, (_, x) => `${x},${50 - sample((x - 100) / 100) * 50}`)
  return { sample, points: points.join(" ") }
}

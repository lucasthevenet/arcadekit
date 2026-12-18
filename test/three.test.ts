import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import * as T from "three"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Renderer } from "arcadekit/browser"
import { Three } from "@arcadekit/three"
import { Rink } from "../examples/rink/rink.ts"
import { model, triangle } from "./triangle.ts"

// Pack the triangle as a GLB with a binary chunk for the headless loader.
function glb() {
  const bytes = Buffer.from(triangle.buffers[0]!.uri.split(",")[1]!, "base64")
  const json = JSON.stringify({ ...triangle, buffers: [{ byteLength: bytes.length }] })
  const metadata = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const header = Buffer.alloc(20)
  header.write("glTF")
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + metadata.length + bytes.length, 8)
  header.writeUInt32LE(metadata.length, 12)
  header.write("JSON", 16)
  const chunk = Buffer.alloc(8)
  chunk.writeUInt32LE(bytes.length)
  chunk.write("BIN", 4)
  return Buffer.concat([header, metadata, chunk, bytes])
}

it.live("a shared binary glTF asset owns the geometry and material until the last lease ends", () => Effect.gen(function*() {
  const ref = Three.gltf("data:model/gltf-binary;base64," + glb().toString("base64"))
  let geometries = 0
  let materials = 0
  yield* Effect.scoped(Effect.gen(function*() {
    const first = yield* Asset.acquire(ref)
    const mesh = first.scene.children[0]
    assert.ok(mesh instanceof T.Mesh)
    assert.equal(mesh.geometry.getAttribute("position").count, 3)
    mesh.geometry.addEventListener("dispose", () => geometries++)
    mesh.material.addEventListener("dispose", () => materials++)
    assert.equal(yield* Effect.scoped(Asset.acquire(ref)), first)
    yield* Asset.clear
    assert.equal(geometries, 0)
    assert.equal(materials, 0)
  })).pipe(Effect.provide(Asset.layer({ maxEntries: 0 })))
  assert.equal(geometries, 1)
  assert.equal(materials, 1)
}))

it.live("external glTF files and malformed payloads fail at decode without follow-up requests", () => Effect.gen(function*() {
  const external = { ...triangle, buffers: [{ uri: "missing.bin", byteLength: 36 }] }
  const linked = model(external)
  for (const ref of [linked, model({})]) {
    const error = yield* Effect.flip(Effect.scoped(Asset.acquire(ref))).pipe(Effect.provide(Asset.layer()))
    assert.equal(error.stage, "decode")
    assert.equal(error.url, ref.source.url)
    if (ref === linked) assert.match(String(error.cause), /self-contained glTF/)
  }
}))

it.live("an invalid WebGL setup fails before the host opens a session", () => Effect.gen(function*() {
  const screen = Three.configure({ pixelRatio: 0 }).scene(Rink).make({ size: [4, 4], view: () => [] })
  const canvas = { ownerDocument: { defaultView: {} } } as HTMLCanvasElement
  const error = yield* Effect.flip(Effect.scoped(BrowserHost.mountEffect(screen, {}, canvas)))
  assert.ok(error instanceof Renderer.Unavailable)
  assert.equal(error.backend, "Three.js")
}))

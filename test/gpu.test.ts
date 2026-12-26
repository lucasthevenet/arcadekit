/** What `@arcadekit/gpu` works out before a graphics card is there. */
import { expect, it } from "@effect/vitest"
import { Gpu } from "@arcadekit/gpu"
import { cellsOf } from "../packages/gpu/src/cells.js"
import { cast, type PictureNode } from "../packages/gpu/src/declare.js"
import { layoutOf, pack, tidy } from "../packages/gpu/src/kinds.js"
import { space } from "../packages/gpu/src/meshes.js"
import { type Drawing, planOf } from "../packages/gpu/src/plan.js"
import { countOf } from "../packages/gpu/src/tables.js"
import { siteOf } from "../packages/gpu/src/wgsl.js"

const at = (fields: Parameters<typeof layoutOf>[0]) => {
  const { cells, stride } = layoutOf(fields)
  return { ...Object.fromEntries(cells.map(cell => [cell.name, cell.at * 4])), stride }
}

it("lays out structs as WGSL does", () => {
  // The two examples of the specification for structs, as far as these kinds go.
  expect(at({ u: "f32", v: "f32", w: "vec2f", x: "f32" })).toEqual({ u: 0, v: 4, w: 8, x: 16, stride: 24 })
  expect(at({ a: "vec2f", b: "vec3f", c: "f32", d: "f32" })).toEqual({ a: 0, b: 16, c: 28, d: 32, stride: 48 })
  // A color is a vec3f, so a number fits behind it, and an angle is an f32.
  expect(at({ at: "vec3f", turn: "angle", color: "color", heat: "f32" })).toEqual({ at: 0, turn: 12, color: 16, heat: 28, stride: 32 })
  expect(at({ seat: "u32", view: "mat4x4f", spin: "quat", cell: "vec2u" })).toEqual({ seat: 0, view: 16, spin: 80, cell: 96, stride: 112 })
  expect(at({ one: "f32" }).stride).toBe(4)
  expect(at({})).toEqual({ stride: 4 })
})

it("packs what the page gives, however it is written", () => {
  const packed = (fields: Parameters<typeof layoutOf>[0], values: object) => {
    const { cells, stride } = layoutOf(fields), bytes = new ArrayBuffer(stride)
    const floats = new Float32Array(bytes), words = new Uint32Array(bytes)
    pack(cells, floats, words, cast(values))
    return { floats: Array.from(floats), words: Array.from(words) }
  }
  expect(packed({ at: "vec3f", heat: "f32" }, { at: { x: 1, y: 2, z: 3 }, heat: 4 }).floats).toEqual([1, 2, 3, 4])
  expect(packed({ at: "vec3f", heat: "f32" }, { at: [1, 2, 3], heat: 4 }).floats).toEqual([1, 2, 3, 4])
  expect(packed({ q: "quat" }, { q: { x: 0, y: 1, z: 0, w: 0.5 } }).floats).toEqual([0, 1, 0, 0.5])
  expect(packed({ i: "i32", u: "u32", v: "vec2u" }, { i: -2, u: 7, v: [8, 9] }).words).toEqual([0xfffffffe, 7, 8, 9])
  // 0x80 of 0xff is .2158605 of the light, and black and white stay what they are.
  const light = packed({ c: "color" }, { c: 0x8000ff }).floats
  expect(light[0]).toBeCloseTo(0.2158605, 6)
  expect(light.slice(1, 3)).toEqual([0, 1])
  expect(packed({ c: "color" }, { c: "#8000ff" }).floats).toEqual(light)
  for (const wrong of ["#fff", "red", -1, 0x1000000]) {
    expect(() => packed({ c: "color" }, { c: wrong })).toThrow("is no color")
  }
  expect(() => packed({ at: "vec3f", heat: "f32" }, { at: [1, 2, 3] })).toThrow('"heat" is missing')
})

/** Every shader of a picture, by what it draws. */
const shaders = (picture: Gpu.Picture<never>) => planOf(cast<PictureNode>(picture)).steps.flatMap((step): readonly Drawing[] =>
  step.kind === "eye" ? step.draws : step.kind === "paint" ? [step.draw] : [])
const picture = (it: unknown) => cast<Gpu.Picture<never>>(it)

it("gives everything a name that WGSL takes and that nothing else has", () => {
  expect(tidy("loop", 1)).toBe("loop_1")
  expect(tidy("__my-field", 2)).toBe("my_field_2")
  expect(tidy("3d", 0)).toBe("d_0")
  const odd = Gpu.given({
    camera: Gpu.eye(), loop: "f32", row: { at: "f32" }, row_at: "f32", "my-day": "f32", kind: { kind: "f32" },
    struct: Gpu.list({ at: "vec3f", var: "color", return: "f32", at_: "f32", normal: "f32", skin: Gpu.image({ size: [4, 4] }) })
  })
  const same = Gpu.wgsl`fn mix(a: f32) -> f32 { return a; }`, other = Gpu.wgsl`fn mix(a: f32) -> f32 { return a * ${same}(1.); }`
  const thing = Gpu.thing({
    each: odd.struct, shape: Gpu.box(), carry: { at: "f32", loop: "u32" }, moves: 0,
    corner: ({ carry, place, mesh }) => Gpu.wgsl`${carry.at} = 1.; ${carry.loop} = 2u; return ${place}(${mesh.position});`,
    color: ({ each, carry }) => Gpu.wgsl`
      ${each.var} * ${each.return} * ${each.at_} * ${each.normal} * ${carry.at} * f32(${carry.loop}) * ${each.skin}(vec2f(0.)).rgb
      * ${other}(${odd.loop} + ${odd.row.at} + ${odd.row_at} + ${odd["my-day"]} + ${odd.kind.kind})`
  })
  const show = Gpu.paint({ name: "camera", color: ({ uv }) => Gpu.wgsl`${odd.camera}(${uv})` })
  const all = shaders(picture(Gpu.picture({ given: odd, sees: { camera: [thing] }, show })))
  expect(all.length).toBe(2)
  const words = /^(alias|array|bool|const|f32|fn|for|i32|if|let|loop|mix|override|return|sampler|struct|switch|u32|var|vec3f|while)$/
  for (const { vertex, fragment } of all) {
    for (const { code } of [vertex, fragment!]) {
      const global = [...code.matchAll(/^(?:@\w+(?:\([^)]*\))? )*(?:struct|fn|var(?:<[^>]*>)?) (\w+)/gm)].map(([, name]) => name!)
      expect(global.length).toBeGreaterThan(1)
      expect(new Set(global).size).toBe(global.length)
      for (const [, members] of code.matchAll(/^struct \w+ \{(.*)\}$/gm)) {
        const names = [...members!.matchAll(/(\w+):/g)].map(([, name]) => name!)
        expect(new Set(names).size).toBe(names.length)
        global.push(...names)
      }
      for (const name of global) expect(name).not.toMatch(words)
      for (const name of global) expect(name).not.toMatch(/^__/)
    }
  }
})

it("refuses what another `given` has declared", () => {
  const solid = { position: "vec3f" } as const
  const declared = () => Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye(), heat: "f32", skin: Gpu.image(), statue: Gpu.mesh(solid),
    dots: Gpu.list({ at: "vec3f", reach: "f32", face: Gpu.image({ size: [4, 4] }) })
  })
  const own = declared(), other = declared()
  const uses = (from: typeof own) => {
    const paint = (code: Gpu.Wgsl) => planOf(cast<PictureNode>(Gpu.picture({
      given: own, sees: { camera: [], sun: [] }, show: Gpu.paint({ name: "all", color: () => code })
    })))
    const thing = (thing: Gpu.Thing) => planOf(cast<PictureNode>(Gpu.picture({ given: own, sees: { camera: [thing], sun: [] }, show: own.camera })))
    const color = () => Gpu.wgsl`vec3f(1.)`, glow = Gpu.sum(from.dots, () => Gpu.wgsl`vec3f(1.)`)
    return {
      "a number": () => paint(Gpu.wgsl`vec4f(${from.heat})`),
      "an image": () => paint(Gpu.wgsl`${from.skin}(vec2f(0.))`),
      'the eye "camera"': () => paint(Gpu.wgsl`vec4f(${from.camera.at}, 1.)`),
      'the eye "camera" ': () => paint(Gpu.wgsl`${from.camera}(vec2f(0.))`),
      'the eye "sun"': () => paint(Gpu.wgsl`vec4f(${from.sun.lit}(vec3f(0.), vec3f(0.)))`),
      'the list "dots"': () => paint(Gpu.wgsl`vec4f(${glow}(vec3f(0.)), 1.)`),
      'the list "dots" ': () => thing(Gpu.thing({ each: from.dots, shape: Gpu.box(), color })),
      'the mesh "statue"': () => thing(Gpu.thing({ shape: from.statue, color }))
    }
  }
  for (const use of Object.values(uses(own))) expect(use).not.toThrow()
  for (const [what, use] of Object.entries(uses(other))) {
    expect(use).toThrow(`A picture uses ${what.trim()} of another \`given\` than its own`)
  }
})

it("knows which words of a piece are code", () => {
  const room = Gpu.given({ camera: Gpu.eye() })
  const body = (color: Gpu.Wgsl) => shaders(picture(Gpu.picture({
    given: room, sees: { camera: [] }, show: Gpu.paint({ name: "words", color: () => color })
  })))[0]!.fragment!.code.split("fn color_() -> vec4f {")[1]!.split("@fragment")[0]
  expect(body(Gpu.wgsl`// this does not return
    vec4f(1.) // nor does this /* return */`)).toMatch(/^ return \/\/ this does not return\n\s+vec4f\(1\.\) \/\/ nor.*\n;/)
  expect(body(Gpu.wgsl`let a = 1.; return vec4f(a);`)).toBe(" let a = 1.; return vec4f(a); }\n")
  const named = Gpu.wgsl`// the old fn lit
    /* and fn that */ fn lit() -> vec4f { return vec4f(1.); }`
  expect(body(Gpu.wgsl`${named}()`)).toMatch(/return lit_\d+\(\)/)
  expect(() => body(Gpu.wgsl`${Gpu.wgsl`let a = 1.; return a;`} * 2.`)).toThrow("Begin it with `fn`")
  expect(() => body(named)).toThrow("lit at ")
  // @ts-expect-error a number of the game would be read once
  expect(() => Gpu.wgsl`${3}`).toThrow("Hole 1 of a shader is 3")
})

it("finds the line of the author's file for any place in a shader", () => {
  const room = Gpu.given({ camera: Gpu.eye(), heat: "f32" })
  const here = Number(/gpu\.test\.ts:(\d+)/.exec(new Error().stack!)![1])
  const cold = Gpu.wgsl`fn cold(a: f32) -> f32 {
    let b = a;
    return bad1 * b;
  }`
  const color = Gpu.wgsl`
    let a = ${room.heat} + ${cold}(1.) + bad2;
    return vec4f(${Gpu.wgsl`a *
      bad3`});`
  const [paint] = shaders(picture(Gpu.picture({ given: room, sees: { camera: [] }, show: Gpu.paint({ name: "lines", color: () => color }) })))
  const { fragment } = paint!
  const line = (word: string) => Number(/gpu\.test\.ts:(\d+)$/.exec(siteOf(fragment!, fragment!.code.indexOf(word)))![1])
  expect([line("bad1"), line("bad2"), line("bad3")]).toEqual([here + 3, here + 6, here + 8])
})

it("builds its shapes with normals that point out of a front that is counterclockwise", () => {
  const data = (mesh: Gpu.Mesh) => cast<{ readonly data: Gpu.MeshData & { readonly normal: Float32Array; readonly uv: Float32Array } }>(mesh).data
  const three = (from: ArrayLike<number>, i: number) => [from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!] as const
  for (const mesh of [Gpu.box([1, 2, 3]), Gpu.ball(2), Gpu.square(2, 3)]) {
    const { position, normal, uv, indices } = data(mesh)
    expect(normal.length).toBe(position.length)
    expect(uv.length / 2).toBe(position.length / 3)
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => three(position, indices[i + k]!)) as [ReturnType<typeof three>, ReturnType<typeof three>, ReturnType<typeof three>]
      const u = b.map((v, k) => v - a[k]!), w = c.map((v, k) => v - a[k]!)
      const front = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!]
      const size = Math.hypot(...front)
      // At its poles a ball has triangles of no size.
      if (size < 1e-6) continue
      const out = three(normal, indices[i]!)
      expect(front.reduce((sum, v, k) => sum + v * out[k]!, 0) / size).toBeGreaterThan(0.9)
    }
  }
  const box = data(Gpu.box([1, 2, 3])).position
  expect([0, 1, 2].map(axis => Math.max(...box.filter((_, i) => i % 3 === axis)))).toEqual([0.5, 1, 1.5])
})

/** The same numbers in every run. */
const dice = (seed: number) => () => {
  seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0
  return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32
}

it("gives out room without an overlap, and gets all of it back in one piece", () => {
  const roll = dice(1), size = 1000, room = space(size), held: { at: number; size: number }[] = []
  let refused = 0
  for (let i = 0; i < 5000; i++) {
    if (roll() < 0.55) {
      const want = 1 + Math.floor(roll() * 60), at = room.take(want)
      if (at === undefined) refused++
      else {
        expect(at >= 0 && at + want <= size).toBe(true)
        expect(held.some(one => at < one.at + one.size && one.at < at + want)).toBe(false)
        held.push({ at, size: want })
      }
    } else if (held.length) {
      const [one] = held.splice(Math.floor(roll() * held.length), 1)
      room.give(one!.at, one!.size)
    }
  }
  expect(refused).toBeGreaterThan(10)
  for (const one of held) room.give(one.at, one.size)
  expect(room.take(size + 1)).toBeUndefined()
  expect(room.take(size)).toBe(0)
  expect(room.take(1)).toBeUndefined()
})

it("finds for a sum every row that reaches a point, and few that do not", () => {
  const wide = 6
  // In the last one, a single row reaches everywhere.
  for (const [spread, count, seed, first = 0] of [[40, 300, 2], [4000, 300, 3], [0, 20, 4], [40, 1, 5], [80, 300, 6, 1000]] as const) {
    const roll = dice(seed), rows = new Float32Array(count * wide)
    for (let row = 0; row < count; row++) {
      rows.set([(roll() - 0.5) * spread, roll() * 8, (roll() - 0.5) * spread, 0, row % 7 === 3 ? 0 : 1 + roll() * 5, 0], row * wide)
    }
    rows[4] = Math.max(rows[4]!, first)
    const cells = cellsOf(rows, count, wide, 0, 4), floats = new Float32Array(cells.buffer), f = Math.fround
    /** As the shader looks it up, rounding after each step. */
    const found = (point: readonly number[]) => {
      const cell = point.map((n, axis) => Math.min(Math.max(Math.floor(f(f(f(n) - floats[axis]!) / floats[3 + axis]!)), 0), cells[6 + axis]! - 1))
      const k = 9 + cell[0]! + cells[6]! * (cell[1]! + cells[7]! * cell[2]!)
      return Array.from(cells.subarray(cells[k]!, cells[k + 1]!))
    }
    let looked = 0, reached = 0
    for (let i = 0; i < 4000; i++) {
      // Half of the points lie right at the rim of a row.
      const row = Math.floor(roll() * count) * wide, far = rows[row + 4]! * (i % 2 ? 1 : 0.99999), axis = i % 3
      const point = [0, 1, 2].map(k => i % 4 < 2 ? (k === 1 ? roll() * 8 : (roll() - 0.5) * spread) : rows[row + k]! + (k === axis ? far : 0))
      const near = Array.from({ length: count }, (_, k) => k).filter(k =>
        Math.hypot(...point.map((n, axis) => n - rows[k * wide + axis]!)) < rows[k * wide + 4]!)
      const listed = found(point)
      expect(new Set(listed).size).toBe(listed.length)
      expect(near.filter(k => !listed.includes(k))).toEqual([])
      looked += listed.length
      reached += near.length
    }
    expect(reached).toBeGreaterThan(100)
    if (spread < 100 && count === 300) expect(looked).toBeLessThan(reached * 8)
    expect(cells.length).toBeLessThan(100 + count * 200)
  }
  // Nobody shines, or somebody is nowhere.
  for (const rows of [new Float32Array(0), new Float32Array([NaN, 0, 0, 0, 3, 0]), new Float32Array([1, 1, 1, 0, -2, 0])]) {
    const cells = cellsOf(rows, rows.length / wide, wide, 0, 4)
    expect(Array.from(cells.subarray(6, 9))).toEqual([0, 0, 0])
  }
})

it("refuses a picture whose images need each other, and says what helps", () => {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye() })
  const seen = (color: Gpu.Wgsl) => Gpu.thing({ shape: Gpu.box(), color: () => color })
  const plan = (thing: Gpu.Thing, show: Gpu.Image = room.camera) => () => planOf(cast<PictureNode>(Gpu.picture({
    given: room, sees: { camera: [thing], sun: [] }, show
  })))
  expect(plan(seen(Gpu.wgsl`vec3f(${room.sun.away}(vec2f(.5)))`))).not.toThrow()
  for (const read of [room.camera.away, room.camera.point, room.camera.moved]) {
    expect(plan(seen(Gpu.wgsl`vec3f(${read}(vec2f(.5)).x)`))).toThrow(/"camera" reads its own image.*`behind`/)
  }
  const fog = Gpu.paint({ name: "fog", color: ({ uv }) => Gpu.wgsl`vec4f(${room.camera.away}(${uv}))` })
  expect(plan(seen(Gpu.wgsl`${fog}(vec2f(.5)).rgb`))).toThrow(/"camera" and "fog" read each other's image.*`behind`/)
  expect(plan(seen(Gpu.wgsl`${room.camera}(vec2f(.5)).rgb`))).toThrow(/"camera" reads its own image\. Declare two eyes, one that is read and one that reads$/)
  // A map of shadows is no image that anybody looks at.
  const dark = seen(Gpu.wgsl`vec3f(${room.sun.lit}(vec3f(0.), vec3f(0.)))`)
  expect(plan(dark, Gpu.paint({ name: "deep", color: ({ uv }) => Gpu.wgsl`${room.camera}(${uv}) + ${room.sun.away}(${uv})` })))
    .toThrow('The eye "sun" is asked for light and also shown as an image. Declare two eyes')
})

it("refuses a paint that wants to know what another one was before", () => {
  const room = Gpu.given({ camera: Gpu.eye() })
  let before!: Gpu.Image
  const first = Gpu.paint({ name: "first", color: use => { before = use.before; return Gpu.wgsl`${before}(${use.uv})` } })
  const plan = (show: Gpu.Image) => planOf(cast<PictureNode>(Gpu.picture({ given: room, sees: { camera: [] }, show })))
  plan(first)
  expect(() => plan(Gpu.paint({ name: "second", color: ({ uv }) => Gpu.wgsl`${before}(${uv})` })))
    .toThrow('Only "first" itself can read what it was before')
})

it("counts the rows of a table, and says which field does not fit", () => {
  const fields = { height: "f32", slope: "vec2f", tint: "color" } as const
  const count = (height: number, slope: number, tint: number) => () => countOf({ kind: "table", fields }, "land", {
    height: new Float32Array(height), slope: new Float32Array(slope), tint: new Uint32Array(tint)
  })
  expect(countOf({ kind: "table", fields }, "land", null)).toBe(0)
  expect(count(0, 0, 0)()).toBe(0)
  expect(count(3, 6, 3)()).toBe(3)
  expect(count(3, 5, 3)).toThrow('The field "slope" of the table "land" has 5 numbers, and each row needs 2')
  expect(count(3, 4, 3)).toThrow('The field "slope" of the table "land" has 2 rows, and "height" has 3')
  expect(count(3, 6, 9)).toThrow('The field "tint" of the table "land" has 9 rows, and "height" has 3')
  expect(() => countOf({ kind: "table", fields }, "land", cast({ height: new Float32Array(1) }))).toThrow('The field "slope" of the table "land" is missing')
})

it("refuses rows that cannot be made, and says why", () => {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye(), tries: "u32", time: "f32", land: Gpu.table({ x: "f32" }), dots: Gpu.list({ x: "f32" }) })
  const give = (given: Gpu.Given<{}>, show: Gpu.Image) => planOf(cast<PictureNode>(Gpu.picture({ given: cast<typeof room>(given), sees: { camera: [], sun: [] }, show })))
  const plan = (rows: { readonly read: { readonly x: Gpu.Hole } }, given: Gpu.Given<{}> = room) =>
    give(given, Gpu.paint({ name: "show", color: () => Gpu.wgsl`vec4f(${rows.read.x}(0u))` }))
  const rows = (name: string, code: () => Gpu.Hole, many: number | Gpu.Value<"u32"> = 8) => Gpu.rows({
    name, many, fields: { x: "f32" }, make: ({ row }) => Gpu.wgsl`${row.x} = ${code()}; return true;`
  })
  const one = Gpu.wgsl`1.`

  // How many there are is a number that the renderer has to know before.
  for (const many of [0, 7, room.tries, room.land.count, room.dots.count]) expect(plan(rows("a", () => one, many)).makes).toHaveLength(1)
  for (const many of [-1, 1.5, NaN, Infinity, room.time, Gpu.wgsl`8u`, null]) {
    expect(() => rows("a", () => one, cast(many))).toThrow('The rows "a" need a whole number for `many`, or a "u32" out of `given`')
  }
  const other = Gpu.given({ tries: "u32", land: Gpu.table({ x: "f32" }) })
  expect(() => plan(rows("a", () => one, other.tries))).toThrow("another `given`")
  expect(() => plan(rows("a", () => Gpu.wgsl`${other.land.read.x}(0u)`))).toThrow('the table "land"')

  // Each comes after what it reads, and once.
  const base = rows("base", () => one), left = rows("left", () => Gpu.wgsl`${base.read.x}(0u)`)
  const top = rows("top", () => Gpu.wgsl`${left.read.x}(0u) + ${base.read.x}(1u)`)
  expect(plan(top).makes.map(make => make.rows.name)).toEqual(["base", "left", "top"])
  const self: Gpu.Rows<{ readonly x: "f32" }> = rows("self", () => Gpu.wgsl`${self.read.x}(0u)`)
  expect(() => plan(self)).toThrow('The rows "self" read themselves. What they were in the last picture is in `before`')
  const a: Gpu.Rows<{ readonly x: "f32" }> = rows("a", () => Gpu.wgsl`${b.read.x}(0u)`), b = rows("b", () => Gpu.wgsl`${a.read.x}(0u)`)
  expect(() => plan(a)).toThrow('The rows "a" and "b" read each other, so none of them can be made first')
  let before!: { readonly x: Gpu.Hole }
  const first = Gpu.rows({ name: "first", many: 1, fields: { x: "f32" }, make: use => { before = use.before; return Gpu.wgsl`return ${before.x}(0u) > 0.;` } })
  plan(first)
  expect(() => plan(rows("second", () => Gpu.wgsl`${before.x}(0u)`))).toThrow('Only the rows "first" themselves can read what they were before')

  // They come before every image that this picture paints.
  const paint = Gpu.paint({ name: "paint", color: () => Gpu.wgsl`vec4f(1.)` })
  for (const read of [
    Gpu.wgsl`${paint}(vec2f(.5)).x`, Gpu.wgsl`${room.camera}(vec2f(.5)).x`, Gpu.wgsl`${room.camera.away}(vec2f(.5))`,
    Gpu.wgsl`${room.camera.moved}(vec2f(.5)).x`, Gpu.wgsl`${room.sun.lit}(vec3f(0.), vec3f(0.))`, Gpu.wgsl`${Gpu.glow(paint)}(vec2f(.5)).x`
  ]) {
    expect(() => plan(rows("late", () => read))).toThrow(
      'The rows "late" read an image that this picture paints, and all rows are made before that. They can read what the page gives, and other rows')
  }
  expect(plan(rows("near", () => Gpu.wgsl`${room.camera.at}.x + ${room.camera.project}(vec3f(0.)).x`)).makes).toHaveLength(1)

  // Nobody can sort what only the card knows.
  const smoke = { each: base, shape: Gpu.box(), color: () => Gpu.wgsl`vec4f(1.)` } as const
  Gpu.thing({ ...smoke, blend: "add" })
  // @ts-expect-error The types say so too.
  expect(() => Gpu.thing({ ...smoke, blend: "over" })).toThrow('The rows "base" would have to be sorted far to near for "over". Use "add", or a list')
})

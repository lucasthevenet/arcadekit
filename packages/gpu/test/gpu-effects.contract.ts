/** The effects of a game that looks close to a photo. `packages/gpu/test/browser/gpu-effects.test.ts` paints the picture. */
import { Gpu } from "@arcadekit/gpu"

const world = Gpu.given({
  camera: Gpu.eye({ edges: "shifting" }),
  sun: Gpu.eye({ size: [2048, 2048] }),
  time: "f32", dt: "f32", cut: "f32", tries: "u32", first: "u32", wind: "vec3f",
  land: Gpu.table({ height: "f32", dense: "f32" }),
  body: Gpu.table({ rest: "vec3f", owners: "vec4u", shares: "vec4f" }),
  bones: Gpu.table({ turn: "vec4f", move: "vec3f" }),
  fans: Gpu.table({ from: "u32", many: "u32" }),
  around: Gpu.table({ a: "u32", b: "u32" }),
  suit: Gpu.mesh({ position: "vec3f", point: "u32" }),
  puffs: Gpu.list({ at: "vec3f", speed: "vec3f", born: "f32", size: "f32" })
})

// Rows: grass is sown on the card, and nobody declares how much there can be.
const tufts = Gpu.rows({
  name: "tufts", many: world.tries, fields: { at: "vec3f", turn: "angle", size: "vec3f" },
  make: ({ index, row }) => Gpu.wgsl`
    let metre = ${world.first} + ${index} / 200u;
    let luck = fract(f32(${index}) * .7548776662);
    if (luck >= ${world.land.read.dense}(metre)) { return false; }
    ${row.at} = vec3f(luck * 90., ${world.land.read.height}(metre), f32(metre));
    ${row.turn} = luck * 40.;
    ${row.size} = vec3f(.1, .4 + luck, .1);
    return true;`
})
const grass = Gpu.thing({
  each: tufts, shape: Gpu.square(1, 3), sides: "both", moves: 0.5,
  corner: ({ mesh, place }) => Gpu.wgsl`
    let p = ${place}(${mesh.position});
    return p + ${world.wind} * sin(${world.time} + p.x) * (1. - ${mesh.uv}.y);`,
  color: ({ at, normal }) => Gpu.wgsl`vec3f(.3, .4, .1) * (.1 + ${world.sun.lit}(${at}, ${normal}))`
})

// Rows and tables: a skin moves with its bones, and its normals come from the points around.
const points = Gpu.rows({
  name: "points", many: world.body.count, fields: { p: "vec3f" },
  make: ({ index, row }) => Gpu.wgsl`
    let rest = ${world.body.read.rest}(${index}); let shares = ${world.body.read.shares}(${index}); let owners = ${world.body.read.owners}(${index});
    for (var i = 0; i < 4; i++) {
      let q = ${world.bones.read.turn}(owners[i]);
      ${row.p} += shares[i] * (rest + 2. * cross(q.xyz, cross(q.xyz, rest) + q.w * rest) + ${world.bones.read.move}(owners[i]));
    }
    return true;`
})
const normals = Gpu.rows({
  name: "normals", many: world.fans.count, fields: { n: "vec3f" },
  make: ({ index, row }) => Gpu.wgsl`
    let p = ${points.read.p}(${index}); let start = ${world.fans.read.from}(${index});
    for (var i = start; i < start + ${world.fans.read.many}(${index}); i++) {
      ${row.n} += cross(${points.read.p}(${world.around.read.a}(i)) - p, ${points.read.p}(${world.around.read.b}(i)) - p);
    }
    return true;`
})
const rider = Gpu.thing({
  shape: world.suit, carry: { n: "vec3f" }, moves: 3,
  corner: ({ mesh, carry }) => Gpu.wgsl`
    ${carry.n} = ${normals.read.n}(${mesh.point});
    return ${points.read.p}(${mesh.point});`,
  color: ({ carry }) => Gpu.wgsl`vec3f(.5) * max(normalize(${carry.n}).y, .1)`
})

// Depth: smoke without an edge where it meets the road.
const smoke = Gpu.thing({
  each: world.puffs, shape: Gpu.square(), blend: "over", moves: 40,
  corner: ({ each, mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) + ${each.speed} * (${world.time} - ${each.born})`,
  color: ({ behind }) => Gpu.wgsl`vec4f(vec3f(.6), .5 * saturate(${behind} / .4))`
})

// Depth: dark corners at half the size, and shafts of light at a quarter.
const corners = Gpu.paint({
  name: "corners", size: 0.5,
  color: ({ uv, pixel }) => Gpu.wgsl`
    let p = ${world.camera.point}(${uv}); let off = 1. / ${world.camera.size};
    let n = normalize(cross(${world.camera.point}(${uv} - vec2f(0., off.y)) - p, ${world.camera.point}(${uv} + vec2f(off.x, 0.)) - p));
    var hidden = 0.;
    for (var i = 0; i < 12; i++) {
      let a = f32(i) * 2.4 + f32(${pixel}.x % 4u); let r = f32(i + 1) * 3.;
      let away = ${world.camera.point}(${uv} + vec2f(cos(a), sin(a)) * r * off) - p;
      hidden += max(dot(away, n) - .01, 0.) / (dot(away, away) + .1);
    }
    return vec4f(vec3f(saturate(1. - hidden * .1)), 1.);`
})
const shafts = Gpu.paint({
  name: "shafts", size: 0.25,
  color: ({ uv }) => Gpu.wgsl`
    let way = normalize(${world.camera.point}(${uv}) - ${world.camera.at}); let stop = min(${world.camera.away}(${uv}), 170.);
    var light = 0.;
    for (var i = 0; i < 16; i++) { light += ${world.sun.lit}(${world.camera.at} + way * stop * (f32(i) + .5) / 16., vec3f(0.)); }
    return vec4f(vec3f(light / 16. * stop * .002), 1.);`
})
const lit = Gpu.paint({
  name: "lit",
  color: ({ uv }) => Gpu.wgsl`vec4f(${world.camera}(${uv}).rgb * ${corners}(${uv}).r + ${shafts}(${uv}).rgb, 1.)`
})

// Motion and the previous picture: smooth edges out of many pictures.
const settled = Gpu.paint({
  name: "settled",
  color: ({ uv, size, before }) => Gpu.wgsl`
    let now = ${lit}(${uv} + ${world.camera.shift}).rgb; let was = ${uv} - ${world.camera.moved}(${uv});
    let old = ${before}(was);
    if (${world.cut} > 0. || old.a == 0. || any(was != saturate(was))) { return vec4f(now, 1.); }
    var low = now; var high = now;
    for (var i = 0; i < 4; i++) {
      let c = ${lit}(${uv} + ${world.camera.shift} + vec2f(f32(i & 1), f32(i >> 1)) * 2. / ${size} - 1. / ${size}).rgb;
      low = min(low, c); high = max(high, c);
    }
    return vec4f(mix(clamp(old.rgb, low, high), now, .1), 1.);`
})
const streaked = Gpu.paint({
  name: "streaked",
  color: ({ uv }) => Gpu.wgsl`
    let way = ${world.camera.moved}(${uv}) / (96. * ${world.dt});
    var sum = vec3f(0.);
    for (var i = 0; i < 8; i++) { sum += ${settled}(${uv} + way * ((f32(i) + .5) / 8. - .5)).rgb; }
    return vec4f(sum / 8., 1.);`
})
// One pixel that remembers how bright it is.
const adapted = Gpu.paint({
  name: "adapted", size: [1, 1],
  color: ({ before }) => Gpu.wgsl`
    var sum = 0.;
    for (var i = 0; i < 64; i++) { sum += dot(${streaked}((vec2f(f32(i % 8), f32(i / 8)) + .5) / 8.).rgb, vec3f(.3, .6, .1)); }
    let was = ${before}(vec2f(.5));
    return vec4f(vec3f(mix(sum / 64., was.r, was.a * exp(-1.1 * ${world.dt}))), 1.);`
})
const show = Gpu.paint({ name: "show", color: ({ uv }) => Gpu.wgsl`vec4f(${streaked}(${uv}).rgb * .2 / (${adapted}(vec2f(.5)).r + .05), 1.)` })

export const picture = Gpu.picture({
  given: world, sees: { camera: [grass, rider, smoke], sun: [grass, rider] }, show: Gpu.glow(show)
})

// A simulation on the card: each spark goes on from where it was.
export const sparks = Gpu.rows({
  name: "sparks", many: 10_000, fields: { at: "vec3f", speed: "vec3f", left: "f32" },
  make: ({ index, row, before }) => Gpu.wgsl`
    ${row.left} = ${before.left}(${index}) - ${world.dt};
    ${row.speed} = ${before.speed}(${index}) - vec3f(0., 9.8, 0.) * ${world.dt};
    ${row.at} = ${before.at}(${index}) + ${row.speed} * ${world.dt};
    if (${row.left} <= 0.) { ${row.left} = 1. + fract(f32(${index}) * .618); ${row.at} = vec3f(0.); ${row.speed} = vec3f(0., 5., 0.); }
    return true;`
})
const spark = Gpu.thing({ each: sparks, shape: Gpu.box([0.2, 0.2, 0.2]), blend: "add", color: () => Gpu.wgsl`vec4f(.3)` })
export const fountain = Gpu.picture({ given: world, sees: { camera: [spark], sun: [] }, show: world.camera })

// ---- What must not pass
export const refused = () => {
  Gpu.thing({ shape: Gpu.box(),
    // @ts-expect-error Only what lets light through has something behind it.
    color: ({ behind }) => Gpu.wgsl`vec3f(${behind})` })
  // @ts-expect-error A lamp grid is made from what the page gives.
  Gpu.sum(sparks, () => Gpu.wgsl`vec3f(1.)`)
  // @ts-expect-error A plain number of the game would be read once.
  Gpu.rows({ name: "a", many: world.dt, fields: { at: "vec3f" }, make: () => Gpu.wgsl`return true;` })
  // @ts-expect-error No such field.
  Gpu.wgsl`${points.read.q}(0u)`
  // @ts-expect-error Rows that a shader makes have no meshes or images.
  Gpu.rows({ name: "b", many: 1, fields: { face: Gpu.image({ size: [4, 4] }) }, make: () => Gpu.wgsl`return true;` })
  // @ts-expect-error `at` is where a row stands.
  Gpu.rows({ name: "c", many: 1, fields: { at: "f32" }, make: () => Gpu.wgsl`return true;` })
}
export const data = (all: Gpu.Data<typeof world>) => all.bones
export const missing: Parameters<typeof data>[0]["bones"] = {
  turn: new Float32Array(4),
  // @ts-expect-error A table takes numbers in one array.
  move: [[0, 0, 0]]
}

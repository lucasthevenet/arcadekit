// Paints every surface once at load. Each layer tiles, so its noise repeats after `period` cells. The first pass paints
// colour and height, the second looks at the heights around each point and works out slope and shade. materials.ts adds
// `own`, which asks a theme for its surfaces before it asks `paint`.
struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
// A constant of the pipeline: each layer compiles its own few lines and none of the others.
override layer: u32;
@group(0) @binding(0) var bumps: texture_2d<f32>;

const WAVES = 11u;

@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
fn hash(p: vec2f, seed: f32) -> vec3f {
  var q = fract(vec3f(p.xyx + seed * 17.13) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
fn tile(p: vec2f, period: vec2f) -> vec2f { return p - period * floor(p / period); }
fn grain(uv: vec2f, period: vec2f, seed: f32) -> f32 {
  let p = uv * period; let i = floor(p); let f = p - i; let t = f * f * f * (f * (f * 6. - 15.) + 10.);
  let at = array<f32, 4>(hash(tile(i, period), seed).x, hash(tile(i + vec2f(1., 0.), period), seed).x,
    hash(tile(i + vec2f(0., 1.), period), seed).x, hash(tile(i + 1., period), seed).x);
  return mix(mix(at[0], at[1], t.x), mix(at[2], at[3], t.x), t.y);
}
fn value(uv: vec2f, period: f32, seed: f32) -> f32 { return grain(uv, vec2f(period), seed); }
fn fbm(uv: vec2f, period: f32, octaves: i32, seed: f32) -> f32 {
  var sum = 0.; var weight = .5; var cells = period;
  for (var i = 0; i < octaves; i++) { sum += weight * value(uv, cells, seed + f32(i)); cells *= 2.; weight *= .5; }
  return sum;
}
fn spread(x: f32) -> f32 { return clamp((x - .5) * 1.9 + .5, 0., 1.); }

// off: from the middle of the nearest cell to here. near: how far that is, rim: how far the next cell's border is.
struct Cell { off: vec2f, near: f32, rim: f32, id: vec3f }
fn cell(uv: vec2f, period: vec2f, seed: f32) -> Cell {
  let p = uv * period; let i = floor(p); let f = p - i;
  var out = Cell(vec2f(0.), 9., 9., vec3f(0.));
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec2f(f32(x), f32(y)); let h = hash(tile(i + g, period), seed);
    let off = f - g - (.1 + .8 * h.xy); let d = length(off);
    if (d < out.near) {
      out.rim = out.near; out.near = d; out.off = off; out.id = fract(h.zxy * 7.31 + h.yzx);
    } else if (d < out.rim) { out.rim = d; }
  } }
  out.rim -= out.near;
  return out;
}
// Round stones that lie on each other: height of the top one, its number, and how near its edge is.
fn stones(uv: vec2f, period: f32, seed: f32, share: f32) -> vec3f {
  let c = cell(uv, vec2f(period), seed);
  let size = mix(.32, .62, c.id.x); let turn = c.id.y * 6.2831; let way = vec2f(cos(turn), sin(turn));
  let d = length(vec2f(dot(c.off, way), dot(c.off, vec2f(-way.y, way.x)) * mix(1., 1.7, c.id.z))) / size;
  let there = step(c.id.z, share) * step(d, 1.);
  return vec3f(sqrt(max(0., 1. - d * d * d)) * (.5 + .5 * size) * there, c.id.y, there);
}
// Straws thrown on the ground. x: height of the top one, y: its number, z: along it.
fn straws(uv: vec2f, period: f32, seed: f32, long: f32, thin: f32, tangle: f32) -> vec3f {
  let p = uv * period; let i = floor(p); let f = p - i;
  var top = vec3f(0.);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec2f(f32(x), f32(y)); let h = hash(tile(i + g, vec2f(period)), seed);
    let k = hash(tile(i + g, vec2f(period)), seed + 5.);
    let turn = .9 + (h.z - .5) * tangle; let way = vec2f(cos(turn), sin(turn));
    let off = f - g - h.xy; let along = dot(off, way); let bent = (k.x - .5) * .5 * along * along;
    let across = abs(dot(off, vec2f(-way.y, way.x)) + bent) / (thin * (1. - .7 * abs(along) / long));
    if (abs(along) > long || across > 1.) { continue; }
    let high = (.25 + .75 * k.y) * (1. - .45 * across * across);
    if (high > top.x) { top = vec3f(high, k.z, along / long * .5 + .5); }
  } }
  return top;
}

struct Stuff { color: vec3f, height: f32, rough: f32, slope: vec2f }
fn stuff(color: vec3f, height: f32, rough: f32) -> Stuff { return Stuff(color, height, rough, vec2f(0.)); }
// Numbers that are no colour. They pass through the square root unchanged.
fn numbers(n: vec3f, height: f32) -> Stuff { return Stuff(n * n, height, 1., vec2f(0.)); }

fn paint(uv: vec2f) -> Stuff {
  switch layer {
    case 0u: { // asphalt, 2 m: chippings in a dark binder
      let a = stones(uv, 118., 1., .75); let b = stones(uv + .37, 205., 2., .85);
      let c = stones(uv + .71, 340., 3., 1.);
      let top = max(a.x, max(b.x * .85, c.x * .66));
      let id = select(select(c.y, b.y, b.x * .85 >= c.x * .66), a.y, a.x >= top);
      let binder = vec3f(.075, .072, .068) * (.7 + .6 * value(uv, 260., 4.));
      var chip = mix(vec3f(.15, .143, .132), vec3f(.33, .315, .29), id * id);
      chip = mix(chip, vec3f(.27, .2, .145), step(.86, fract(id * 9.7)));
      let bare = ramp(.25, .62, top) * (.55 + .45 * spread(fbm(uv, 24., 3, 5.)));
      return stuff(mix(binder, chip, bare) * (.86 + .28 * fbm(uv, 7., 4, 6.)), top * .8 + .2 * bare,
        mix(.86, .66, bare));
    }
    case 1u: { // dry earth, 3 m: crumbs, pebbles, hairline cracks and a few dead stalks
      let n = fbm(uv, 5., 6, 10.); let crumbs = stones(uv, 96., 11., .6); let grit = stones(uv + .3, 230., 12., .7);
      let pebble = stones(uv + .02 * n, 44., 13., .1);
      let c = cell(uv + .02 * vec2f(n, fbm(uv, 9., 4, 14.)), vec2f(15.), 15.);
      let crack = ramp(.0, .06, c.rim) + ramp(.32, .46, n);
      let stalk = straws(uv, 19., 16., .8, .022, 6.) * step(.62, value(uv, 6., 17.));
      var color = mix(vec3f(.19, .13, .08), vec3f(.40, .30, .195), spread(n));
      color *= .78 + .3 * crumbs.x + .22 * grit.y * grit.z;
      color = mix(color, vec3f(.38, .325, .255) * (.6 + .55 * pebble.y), pebble.z * .8);
      color *= mix(.72, 1., clamp(crack, 0., 1.));
      color = mix(color, vec3f(.55, .45, .28), step(.05, stalk.x) * .8);
      return stuff(color, n * .55 + crumbs.x * .13 + grit.x * .06 + pebble.x * .5 + stalk.x * .15
        + .08 * clamp(crack, 0., 1.), .95);
    }
    case 2u: { // dead grass lying down, 2.5 m
      var h = 0.; var id = .5; var along = 0.;
      for (var i = 0; i < 7; i++) {
        let k = f32(i); let s = straws(uv + .17 * k, 21. + k * 8., 20. + k, .98, .02 + .008 * k, 2.2 + k * .5);
        let high = s.x * (.4 + .1 * k);
        if (high > h) { h = high; id = s.y; along = s.z; }
      }
      let n = fbm(uv, 4., 4, 27.); let ground = vec3f(.19, .135, .08) * (.6 + .8 * n);
      var straw = mix(vec3f(.32, .245, .14), vec3f(.66, .55, .37), id);
      straw = mix(straw, vec3f(.40, .33, .14), step(.88, fract(id * 5.3)));
      straw *= (.42 + .8 * h) * (.8 + .4 * along) * (.75 + .5 * n);
      return stuff(mix(ground, straw, ramp(.02, .18, h)), h * .85 + n * .15, .9);
    }
    case 3u: { // rock, 6 m: broken blocks, rough where it broke, split in a few places
      let bend = vec2f(fbm(uv, 3., 5, 30.), fbm(uv, 3., 5, 36.)) - .5; let q = uv + bend * .16;
      let big = cell(q, vec2f(5., 7.), 31.); let mid = cell(q + bend * .06, vec2f(13., 19.), 32.);
      let tilt = (big.id.z - .5) * .55 + dot(big.off, big.id.xy - .5) * 1.5 + (mid.id.z - .5) * .26
        + dot(mid.off, mid.id.xy - .5) * .8;
      var craggy = 0.; var weight = .5; var cells = 8.;
      for (var i = 0; i < 6; i++) {
        let r = 1. - abs(value(q, cells, 40. + f32(i)) * 2. - 1.); craggy += weight * r * r; cells *= 2.; weight *= .56;
      }
      let where_split = spread(fbm(uv, 6., 3, 34.));
      let split = mix(1., ramp(0., .09, big.rim), ramp(.35, .6, where_split))
        * mix(1., ramp(0., .12, mid.rim), .7 * ramp(.5, .75, where_split));
      let grit = value(uv, 300., 48.) * .6 + value(uv, 150., 49.) * .4;
      let h = clamp((.16 + tilt * .5 + craggy * .6 + grit * .1) * mix(.35, 1., split), 0., 1.);
      let stain = fbm(uv, 4., 5, 37.);
      var color = mix(vec3f(.235, .195, .15), vec3f(.50, .44, .36), clamp(h * 1.1 + stain * .5 - .25, 0., 1.));
      color = mix(color, vec3f(.40, .28, .175), ramp(.5, .72, stain) * .5);
      color *= (.7 + .6 * craggy) * (.74 + .52 * grit) * (.88 + .24 * big.id.z) * mix(.45, 1., split);
      return stuff(color, h, .88);
    }
    case 4u: { // gravel, 1.5 m
      let a = stones(uv, 23., 40., .14); let b = stones(uv + .4, 38., 41., .55); let c = stones(uv + .8, 84., 42., .8);
      let d = stones(uv + .2, 170., 43., 1.);
      let sizes = array<vec2f, 4>(vec2f(a.x, a.y), vec2f(b.x * .62, b.y), vec2f(c.x * .4, c.y), vec2f(d.x * .24, d.y));
      var top = vec2f(0., .4); for (var i = 0; i < 4; i++) { if (sizes[i].x > top.x) { top = sizes[i]; } }
      let n = fbm(uv, 6., 4, 44.);
      var stone = mix(vec3f(.22, .19, .155), vec3f(.50, .46, .40), top.y);
      stone = mix(stone, vec3f(.38, .26, .17), step(.8, fract(top.y * 7.7)));
      return stuff(mix(vec3f(.24, .18, .125) * (.6 + .8 * n),
        stone * (.55 + .55 * n) * (.65 + .5 * ramp(0., .5, top.x)), ramp(.03, .12, top.x)), top.x * .8 + n * .2, .9);
    }
    case 5u: { // bark, 1 m around: plates between deep furrows
      let n = fbm(uv, 5., 5, 50.); let q = uv + vec2f(.05 * (n - .5) + .02 * value(uv, 14., 51.), 0.);
      let plate = cell(q, vec2f(9., 4.), 52.); let flake = cell(q, vec2f(24., 13.), 53.);
      let ridge = ramp(.0, .32, plate.rim) * (.7 + .3 * ramp(0., .2, flake.rim)); let fine = fbm(uv, 40., 3, 54.);
      let color = mix(vec3f(.065, .042, .03), vec3f(.29, .21, .15), ridge * .75 + n * .25)
        * (.7 + .3 * plate.id.x + .4 * (fine - .3));
      return stuff(color, ridge * .8 + .2 * fine, .95);
    }
    case 6u: { // needles and leaves on the ground, 2 m
      var h = 0.; var id = .5;
      for (var i = 0; i < 4; i++) {
        let k = f32(i); let s = straws(uv + .23 * k, 46. + k * 13., 60. + k, .7, .05, 6.28);
        let high = s.x * (.5 + .14 * k);
        if (high > h) { h = high; id = s.y; }
      }
      let leaf = straws(uv, 21., 66., .42, .17, 6.28); if (leaf.x > h) { h = leaf.x; id = leaf.y; }
      let n = fbm(uv, 6., 4, 67.);
      return stuff(mix(vec3f(.10, .065, .04) * (.6 + .8 * n),
        mix(vec3f(.17, .10, .055), vec3f(.42, .29, .16), id) * (.45 + .75 * h), ramp(.03, .15, h)), h * .8 + n * .2,
        .95);
    }
    case 9u: { // asphalt as a rider sees it: 2 m across and 32 m along, every chipping drawn out to a streak
      var tone = 0.; let across = array<f32, 5>(420., 300., 190., 90., 34.);
      let along = array<f32, 5>(17., 13., 11., 7., 5.); let share = array<f32, 5>(.3, .27, .2, .13, .1);
      for (var i = 0; i < 5; i++) {
        tone += share[i] * grain(uv + vec2f(0., .13 * f32(i)), vec2f(across[i], along[i]), 90. + f32(i));
      }
      let bright = spread(spread(tone));
      return stuff(vec3f(.134, .133, .130) * (.78 + .44 * bright), bright, .74);
    }
    case 10u: { // cracks, chipped paint, and two clouds: numbers for the road and the land
      let bend = vec2f(fbm(uv, 7., 4, 100.), fbm(uv, 7., 4, 104.)) - .5; let c = cell(uv + bend * .07, vec2f(9.), 101.);
      let fine = cell(uv + bend * .05, vec2f(23.), 102.);
      let lines = min(ramp(.012, .05, c.rim), mix(1., ramp(.01, .07, fine.rim), .6 * step(.5, c.id.x)));
      let chips = spread(.6 * fbm(uv, 26., 5, 103.) + .4 * fbm(uv, 5., 4, 107.));
      return numbers(vec3f(lines, chips, spread(fbm(uv, 4., 6, 110.))), spread(fbm(uv, 5., 6, 120.)));
    }
    case WAVES: { // wind waves. Whole numbers of them fit into the tile, and the wind blows along x
      var h = 0.; var slope = vec2f(0.);
      for (var i = 0; i < 40; i++) {
        let r = hash(vec2f(f32(i), 3.), 130.); let size = 2.5 * pow(1.095, f32(i));
        let turn = (r.x - .5) * 2.5 * (.5 + f32(i) / 60.);
        let k = round(vec2f(cos(turn), sin(turn)) * size); let phase = dot(k, uv) * 6.28318 + r.y * 6.28318;
        // Crests are sharper than troughs.
        let high = exp(1.1 * (sin(phase) - 1.)); let steep = .052 / max(length(k), 1.);
        h += steep * high; slope += steep * k * 1.1 * high * cos(phase);
      }
      return Stuff(vec3f(clamp(h * 2.2, 0., 1.)), clamp(h * 2.2, 0., 1.), .2, slope * 5.2);
    }
    default: { // cloth: 7 cotton, 8 denim, a few centimetres
      let twill = layer == 8u; let count = 32.; let q = uv * count; let i = floor(q);
      let over = step(.5, fract((i.x + i.y * select(1., 3., twill)) / select(2., 4., twill)));
      let warp = sin(fract(q.x) * PI) * (.65 + .35 * sin(fract(q.y) * PI));
      let weft = sin(fract(q.y) * PI) * (.65 + .35 * sin(fract(q.x) * PI));
      let h = mix(warp, weft * .85, over) * (.85 + .3 * hash(tile(i, vec2f(count)), 80.).x);
      return stuff(vec3f(.6 + .4 * h), h, .9);
    }
  }
}
const PI = 3.14159265;

struct Painted { @location(0) color: vec4f, @location(1) bump: vec4f }
@fragment fn paint_layer(in: Corner) -> Painted {
  let s = own(in.uv);
  return Painted(vec4f(sqrt(max(s.color, vec3f(0.))), s.height), vec4f(s.height, s.rough, s.slope));
}

fn bump(at: vec2i) -> f32 { return textureLoad(bumps, (at + 4096) & vec2i(1023), 0).r; }
@fragment fn carve(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let own = textureLoad(bumps, at, 0);
  if (layer == WAVES) { return vec4f(clamp(own.zw, vec2f(-1.), vec2f(1.)) * .5 + .5, own.y, 1.); }
  let slope = vec2f(bump(at + vec2i(1, 0)) - bump(at - vec2i(1, 0)), bump(at + vec2i(0, 1)) - bump(at - vec2i(0, 1)))
    * 2.2;
  // What stands higher around a point hides the sky from it.
  var wall = 0.;
  for (var i = 0; i < 16; i++) {
    let r = select(3., 9., i > 7); let a = f32(i) * .7854 + select(0., .39, i > 7);
    wall += max(0., bump(at + vec2i(vec2f(cos(a), sin(a)) * r)) - own.x);
  }
  return vec4f(clamp(slope, vec2f(-1.), vec2f(1.)) * .5 + .5, own.y, clamp(1.05 - wall / 16. * 2.6, .25, 1.));
}

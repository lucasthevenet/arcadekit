// Paints every surface once at load. Each layer tiles, so its noise repeats after `period` cells.
struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
struct Layer { index: u32 }
@group(0) @binding(0) var<uniform> layer: Layer;

@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}
fn hash(p: vec2f, seed: f32) -> vec3f {
  var q = fract(vec3f(p.xyx + seed * 17.13) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
fn tile(p: vec2f, period: f32) -> vec2f { return p - period * floor(p / period); }
fn value(uv: vec2f, period: f32, seed: f32) -> f32 {
  let p = uv * period; let i = floor(p); let f = p - i; let t = f * f * f * (f * (f * 6. - 15.) + 10.);
  let at = array<f32, 4>(hash(tile(i, period), seed).x, hash(tile(i + vec2f(1., 0.), period), seed).x,
    hash(tile(i + vec2f(0., 1.), period), seed).x, hash(tile(i + 1., period), seed).x);
  return mix(mix(at[0], at[1], t.x), mix(at[2], at[3], t.x), t.y);
}
fn fbm(uv: vec2f, period: f32, octaves: i32, seed: f32) -> f32 {
  var sum = 0.; var weight = .5; var cells = period;
  for (var i = 0; i < octaves; i++) { sum += weight * value(uv, cells, seed + f32(i)); cells *= 2.; weight *= .5; }
  return sum;
}
// x: distance to the nearest point, y: to the border between two cells, z: a number for the cell.
fn stones(uv: vec2f, period: f32, seed: f32) -> vec3f {
  let p = uv * period; let i = floor(p); let f = p - i;
  var first = 9.; var second = 9.; var id = 0.;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec2f(f32(x), f32(y)); let h = hash(tile(i + g, period), seed);
    let d = length(g + h.xy - f);
    if (d < first) { second = first; first = d; id = h.z; } else if (d < second) { second = d; }
  } }
  return vec3f(first, second - first, id);
}

struct Stuff { color: vec3f, height: f32, rough: f32, open: f32 }
fn paint(uv: vec2f, which: u32) -> Stuff {
  switch which {
    case 0u: { // asphalt, 2 m
      let big = stones(uv, 160., 1.); let small = stones(uv, 330., 2.);
      let grit = max(1. - big.x * 1.5, (1. - small.x * 1.6) * .7);
      let tone = .75 + .5 * mix(small.z, big.z, step(small.x, big.x));
      return Stuff(vec3f(.115, .112, .107) * tone * (.55 + .75 * grit) * (.85 + .3 * fbm(uv, 8., 4, 3.)), clamp(grit, 0., 1.), .82 - .2 * grit, .6 + .4 * grit);
    }
    case 1u: { // dry earth, 3 m
      let n = fbm(uv, 6., 7, 10.); let s = stones(uv, 42., 11.); let pebble = ramp(.42, .2, s.x) * step(.55, s.z);
      let base = mix(vec3f(.20, .135, .082), vec3f(.36, .27, .18), n);
      return Stuff(mix(base, vec3f(.34, .30, .25) * (.6 + .6 * s.z), pebble), n * .6 + pebble * .4, .95, .7 + .3 * n);
    }
    case 2u: { // dead grass lying down, 2.5 m
      var h = 0.; var tint = .5;
      for (var i = 0; i < 5; i++) {
        let k = f32(i); let a = 1.3 + k * .55; let q = vec2f(uv.x + .12 * value(uv, 5., 20. + k), uv.y);
        let n = value(vec2f(q.x, q.y), 14. + k * 4., 25. + k) ;
        let blade = abs(sin((q.x * cos(floor(a)) * 90. + q.y * 6. * 6.2831 * 3. + n * 7.) )) ;
        if (blade * (.6 + .1 * k) > h) { h = blade * (.6 + .1 * k); tint = n; }
      }
      return Stuff(mix(vec3f(.24, .175, .085), vec3f(.56, .45, .26), tint * .7 + h * .3) * (.45 + .7 * h), h, .9, .4 + .6 * h);
    }
    case 3u: { // rock, 6 m
      let n = fbm(uv, 4., 8, 30.); let c = stones(uv + .03 * n, 7., 31.); let c2 = stones(uv + .02 * n, 19., 32.);
      let crack = ramp(0., .09, c.y) * mix(.6, 1., ramp(0., .1, c2.y));
      let h = clamp((.35 + n * .7 + c.z * .25) * crack, 0., 1.);
      return Stuff(mix(vec3f(.20, .15, .11), vec3f(.44, .36, .28), n) * (.75 + .35 * c.z) * (.45 + .55 * crack), h, .88, .35 + .65 * crack);
    }
    case 4u: { // gravel, 1.5 m
      let a = stones(uv, 24., 40.); let b = stones(uv, 56., 41.); let top = ramp(.55, .1, a.x) * step(.35, a.z);
      let h = max(top, ramp(.6, .1, b.x) * .55);
      return Stuff(mix(vec3f(.19, .15, .11), vec3f(.42, .37, .31) * (.55 + .7 * mix(b.z, a.z, step(.05, top))), ramp(.05, .3, h)), h, .9, .4 + .6 * h);
    }
    case 5u: { // bark, 1 m around
      let n = fbm(uv, 5., 5, 50.); let ridge = abs(fract(uv.x * 9. + n * 1.6 + .25 * value(uv, 22., 51.)) - .5) * 2.;
      return Stuff(mix(vec3f(.08, .052, .036), vec3f(.27, .19, .135), ridge * .8 + n * .2), ridge, .95, .3 + .7 * ridge);
    }
    case 6u: { // needles and leaves on the ground, 2 m
      let n = fbm(uv, 8., 6, 60.); let s = stones(uv, 60., 61.);
      return Stuff(mix(vec3f(.12, .075, .042), vec3f(.31, .20, .11), n * .6 + s.z * .4), n * .5 + .5 * (1. - s.x), .95, .5 + .5 * n);
    }
    default: { // cloth: 7 cotton, 8 denim, a few centimetres
      let warp = abs(sin(uv.x * 6.2831 * 32.)); let weft = abs(sin(uv.y * 6.2831 * 32.));
      let over = step(.5, fract((floor(uv.x * 32.) + floor(uv.y * 32.) * select(1., 3., which == 8u)) / select(2., 4., which == 8u)));
      let h = mix(warp, weft, over);
      return Stuff(vec3f(.6 + .4 * h), h, .9, .6 + .4 * h);
    }
  }
}
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }

struct Out { @location(0) color: vec4f, @location(1) relief: vec4f }
@fragment fn fs(in: Corner) -> Out {
  let e = 1. / 1024.; let s = paint(in.uv, layer.index);
  let slope = vec2f(paint(in.uv + vec2f(e, 0.), layer.index).height - paint(in.uv - vec2f(e, 0.), layer.index).height,
    paint(in.uv + vec2f(0., e), layer.index).height - paint(in.uv - vec2f(0., e), layer.index).height) * 2.2;
  return Out(vec4f(sqrt(max(s.color, vec3f(0.))), s.height), vec4f(clamp(slope, vec2f(-1.), vec2f(1.)) * .5 + .5, s.rough, s.open));
}

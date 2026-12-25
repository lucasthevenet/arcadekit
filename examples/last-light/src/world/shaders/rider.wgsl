struct Look {
  root: vec4f,    // where the rider's own positions start. w: share of motion blur
  before: vec4f,  // the same in the last picture. w: how much light comes through the shirt
  shirt: vec4f,   // a: how much of the print shows
  jeans: vec4f,
  helmet: vec4f,
  stripe: vec4f,
  line: vec4f,
  wheel: vec4f
}
@group(1) @binding(0) var<uniform> look: Look;

const SHIRT = 0u; const JEANS = 1u; const SKIN = 2u; const GLOVE = 3u; const SHOE = 4u;
const HELMET = 5u; const GRIP = 6u; const WOOD = 7u; const METAL = 8u; const WHEEL = 9u; const PUCK = 10u;

struct Vertex {
  @location(0) p: vec3f,
  @location(1) n: u32,       // as rider-skin.wgsl packs it
  @location(2) was: vec3f,
  @location(3) rest: vec3f,
  @location(4) rest_n: vec2f,
  @location(5) traits: vec4f // stuff / 255, zone / 255, how freely it hangs
}
struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) rest: vec3f,
  @location(3) rest_n: vec3f,
  @location(4) traits: vec2f, // how it bends: -1 in a crease, 1 on a ridge. How freely it hangs
  @location(5) @interpolate(flat) stuff: u32,
  @location(6) now: vec4f,
  @location(7) old: vec4f
}
fn open_normal(e: vec2f) -> vec3f {
  let z = 1. - abs(e.x) - abs(e.y); let t = max(-z, 0.);
  return normalize(vec3f(e.x - sign(e.x) * t, e.y - sign(e.y) * t, z));
}
@vertex fn vs(v: Vertex) -> Point {
  let p = vec4f(v.p + look.root.xyz, 1.);
  let n = open_normal(vec2f(vec2u(v.n, v.n >> 12u) & vec2u(4095u)) / 2047.5 - 1.);
  let traits = vec2f(f32(v.n >> 24u) / 127.5 - 1., v.traits.z);
  return Point(frame.clip * p, p.xyz, n, v.rest, open_normal(v.rest_n), traits, u32(v.traits.x * 255. + .5),
    frame.steady * p, frame.before * vec4f(v.was + look.before.xyz, 1.));
}
@vertex fn shade(@location(0) p: vec3f) -> @builtin(position) vec4f { return frame.clip * vec4f(p + look.root.xyz, 1.); }

// Tilt a normal by a slope given in the space of the resting body, which the picture has since bent and turned.
fn dent(n: vec3f, slope: vec3f, px: vec3f, py: vec3f, rx: vec3f, ry: vec3f) -> vec3f {
  let a = cross(py, n); let b = cross(n, px); let size = dot(px, a);
  let turn = sign(size) * (dot(slope, rx) * a + dot(slope, ry) * b);
  return normalize(abs(size) * n - turn);
}
// Cloth is woven along the body. Read it from the side the surface faces.
fn weave(layer: i32, rest: vec3f, n: vec3f, size: f32, rx: vec3f, ry: vec3f) -> array<vec4f, 2> {
  let flat = abs(n.z) > abs(n.x); let q = select(rest.zy, rest.xy, flat) / size;
  let dx = select(rx.zy, rx.xy, flat) / size; let dy = select(ry.zy, ry.xy, flat) / size;
  let color = textureSampleGrad(materials, tiled, q, layer, dx, dy);
  let relief = textureSampleGrad(reliefs, tiled, q, layer, dx, dy); let s = relief.rg * 2. - 1.;
  return array(color, vec4f(select(vec3f(0., s.y, s.x), vec3f(s, 0.), flat), relief.a));
}
// Share of a pixel, `wide` metres across, that lies inside a shape, and inside a line of some width.
fn inside(d: f32, wide: f32) -> f32 { return clamp(.5 - d / wide, 0., 1.); }
fn line(d: f32, half_width: f32, wide: f32) -> f32 {
  return clamp((min(d + half_width, wide * .5) - max(d - half_width, -wide * .5)) / wide, 0., 1.);
}
// A row of stitches beside a seam: `d` across it, `along` it.
fn stitches(d: f32, along: f32, wide: f32) -> f32 {
  return line(d, .0007, wide) * mix(step(.3, fract(along * 260.)), .7, ramp(.0008, .0022, wide));
}

// An evening on a shirt: a sun cut into slats goes down behind three rows of swell.
fn printed(q: vec2f, cloth: vec3f) -> vec3f {
  let wide = max(fwidth(q.y), .0004); var ink = cloth;
  let sun = length(q - vec2f(0., .035)) - .092;
  let slat = (.055 - q.y) / .021;
  let cut = inside((abs(fract(slat) - .5) - (.32 - .035 * floor(slat))) * .021, wide);
  let heat = mix(vec3f(.72, .1, .03), vec3f(.92, .48, .06), ramp(-.05, .11, q.y));
  ink = mix(ink, heat, inside(sun, wide) * mix(1., cut, step(q.y, .055)) * step(-.012, q.y + .006 * sin(q.x * 60.)));
  let colors = array(vec3f(.02, .17, .22), vec3f(.03, .3, .33), vec3f(.015, .06, .12));
  for (var i = 0; i < 3; i++) {
    let k = f32(i); let half_width = .13 - .017 * k;
    let crest = -.02 - .024 * k + .0075 * sin(q.x * (54. - 5. * k) + k * 1.9);
    let row = max(abs(q.y - crest) - .0082 * sqrt(max(0., 1. - pow(q.x / half_width, 2.))), abs(q.x) - half_width);
    ink = mix(ink, colors[i], inside(row, wide));
  }
  return ink;
}

// Jeans: blue where they are folded away, pale where they rub. Returns the colour, and the thread's share in a.
fn denim(r: vec3f, n: vec3f, bend: f32, wide: f32) -> vec4f {
  let x = abs(r.x); let down = clamp((.97 - r.y) / .942, 0., 1.);
  let u = x - mix(.085, .115, down); let v = r.z - mix(.005, .026, down);
  let back = ramp(.1, .5, n.z); let before = ramp(.1, .5, -n.z);
  let mottle = fbm2(vec2f(x * 21. + n.z, r.y * 13.), 4);
  // Knees, thighs and the seat rub most, and then every ridge.
  var worn = .5 * before * (1. - ramp(.05, .26, abs(r.y - .66))) + .38 * before * (1. - ramp(.02, .09, abs(r.y - .49)));
  worn += .42 * back * (1. - ramp(.02, .1, length(vec2f(x - .085, r.y - .86)))) + .3 * (1. - ramp(.05, .075, r.y));
  worn = clamp(worn * (.55 + .9 * mottle) + .5 * bend + .16 * (mottle - .5), -.3, 1.);
  let faded = look.jeans.rgb * vec3f(2.5, 2.3, 1.95) + vec3f(.008);
  var color = mix(look.jeans.rgb, faded, max(worn, 0.)) * (1. + .5 * min(worn, 0.));
  // Side seams stand up and wear pale beside a dark line.
  let side = ramp(.55, .8, abs(n.x)) * step(r.y, .93);
  color *= 1. - side * (.5 * line(v, .0011, wide) - .3 * line(v - .004, .0022, wide));
  var thread = side * step(0., u) * stitches(v + .0045, r.y, wide);
  let middle = back * step(.8, r.y); color *= 1. - middle * .5 * line(x, .001, wide);
  thread += middle * stitches(x - .0045, r.y, wide);
  // A patch pocket on each side of the seat.
  let q = vec2f(x - .082, r.y - .893);
  let pocket = max(max(abs(q.x) - .056 - .1 * q.y, q.y - .066), -q.y - .068 + .42 * abs(q.x));
  color *= 1. - back * (.42 * line(pocket, .0011, wide) - .1 * inside(pocket, wide));
  thread += back * (stitches(pocket + .003, q.x + q.y, wide) + stitches(pocket + .0075, q.x + q.y, wide));
  thread += stitches(r.y - .068, atan2(u, v) * .07, wide);
  return vec4f(color, clamp(thread, 0., 1.));
}

@fragment fn fs(in: Point, @builtin(front_facing) front: bool) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p);
  let px = dpdx(in.p); let py = dpdy(in.p); let rx = dpdx(in.rest); let ry = dpdy(in.rest);
  let art = printed(in.rest.xy - vec2f(0., 1.235), look.shirt.rgb);
  let r = in.rest; let rn = normalize(in.rest_n); let bend = in.traits.x;
  let wide = max(.0003, .7 * max(length(rx), length(ry)));
  var n = normalize(in.n); if (!front) { n = -n; }
  var s = surface(vec3f(.5), n, .8);
  s.open = contact(in.p, n) * (1. - .6 * clamp(-bend, 0., 1.));
  // The inside of a sleeve or a hem sees little of the sky, but the bars in it are not really there.
  if (!front) { s.open = .3; }
  var thin = 0.;
  switch in.stuff {
    case SHIRT: {
      let cloth = weave(COTTON, r, rn, .06, rx, ry);
      s.albedo = look.shirt.rgb;
      if (rn.z > .2 && front) { s.albedo = mix(s.albedo, art, look.shirt.a * ramp(.2, .4, rn.z)); }
      let collar = 1.493 - .36 * (r.z - .03) - r.y; let rib = inside(collar - .019, wide);
      let hem = r.y - .845; let cuff = .245 - (abs(r.x) - .184 + 1.4 - r.y) * .707;
      let sewn = max(stitches(collar - .021, r.x, wide), max(stitches(hem - .02, r.x + r.z, wide),
        step(.26, abs(r.x)) * max(stitches(cuff - .02, r.z + r.y, wide), stitches(cuff - .025, r.z + r.y, wide))));
      s.albedo *= (.8 + .24 * cloth[0].r) * (1. - .28 * sewn);
      s.albedo *= 1. - rib * mix(.3 * step(.5, fract(atan2(r.x, r.z - .02) * 26.)), .15, ramp(.0008, .002, wide));
      s.normal = dent(n, cloth[1].xyz * .16, px, py, rx, ry); s.rough = .92;
      thin = (.45 + .55 * in.traits.y) * (1. - .5 * rib); s.through = s.albedo * vec3f(.62, .5, .38);
    }
    case JEANS: {
      let cloth = weave(DENIM, r, rn, .05, rx, ry); let dyed = denim(r, rn, bend, wide);
      s.albedo = dyed.rgb * (.55 + .7 * cloth[0].r); s.albedo = mix(s.albedo, vec3f(.4, .2, .07), dyed.a * .8);
      s.normal = dent(n, cloth[1].xyz * .3, px, py, rx, ry); s.rough = .88;
    }
    case SKIN: {
      let tone = fbm2(r.xy * 60. + r.z * 40., 3);
      s.albedo = vec3f(.46, .255, .165) * (.86 + .28 * tone); s.rough = .48; s.through = vec3f(.3, .06, .025); thin = .3;
    }
    case GLOVE: {
      // Leather over the palm and fingers, stretch cloth on the back, a strap at the wrist.
      let strap = inside(abs(abs(r.x) - .575) - .012, wide); let grain = noise2(r.xy * 700.);
      s.albedo = mix(vec3f(.016, .017, .019), vec3f(.045, .043, .04), strap) * (.7 + .6 * grain);
      s.rough = mix(.55, .8, strap);
    }
    case SHOE: {
      let sole = inside(r.y - .0305, wide); let toe = ramp(-.142, -.15, r.z) * (1. - sole);
      let x = abs(r.x) - .12; let laced = step(.6, rn.y) * ramp(-.12, -.112, r.z) * ramp(.012, .004, r.z);
      let lace = laced * inside(abs(x) - .017, wide) * step(.45, fract(r.z * 95. + abs(x) * 9.));
      let canvas = vec3f(.028, .03, .035) * (.75 + .5 * noise2(r.zy * 900.));
      s.albedo = mix(canvas, vec3f(.6, .575, .52), max(sole, max(toe, lace)));
      s.albedo *= 1. - .6 * sole * line(r.y - .021, .0016, wide) - .35 * line(r.y - .031, .0014, wide);
      let flank = step(.6, abs(rn.x)) * step(-.1, r.z) * step(r.z, .05);
      let mark = inside(abs(r.y - .052 - .16 * (r.z + .02)) - .0045, wide) * flank;
      s.albedo = mix(s.albedo, look.line.rgb, mark); s.rough = mix(.85, .55, max(sole, toe));
    }
    case HELMET: {
      let x = abs(r.x); let w = max(.0003, abs(rx.x) + abs(ry.x));
      s.albedo = mix(look.helmet.rgb, look.stripe.rgb, inside(abs(x - .021) - .0125, w));
      s.albedo = mix(s.albedo, look.line.rgb, inside(abs(x - .043) - .004, w)); s.rough = .16; s.f0 = .05;
      // A dark visor in a rubber frame goes round the front, with two vents in the chin bar below it.
      let q = vec2f(atan2(x, .02 - r.z) * .135, r.y - 1.657 + .1 * (r.z + .13));
      let hole = length(max(abs(q) - vec2f(.139, .022 - .06 * max(q.x - .05, 0.)), vec2f(0.))) - .019;
      let vent = length(max(abs(vec2f(q.x - .036, r.y - 1.572)) - vec2f(.016, .0015), vec2f(0.))) - .0035;
      let lower = r.y - 1.546 - .12 * r.z;
      let rubber = max(max(line(hole, .0032, wide), inside(vent, wide) * step(r.z, 0.)), inside(lower, wide));
      s.albedo = mix(mix(s.albedo, vec3f(.007), inside(hole, wide)), vec3f(.012), rubber);
      s.rough = mix(mix(.16, .06, inside(hole, wide)), .7, rubber);
      s.f0 = mix(.05, .1, inside(hole, wide)) * (1. - .6 * rubber);
      if (!front) { s.albedo = vec3f(.02); s.rough = .95; }
    }
    case GRIP: {
      let grain = hash21(floor(r.xz * 700.)); let scuffed = fbm2(r.xz * vec2f(30., 14.), 4);
      s.albedo = vec3f(.011, .0112, .012) * (.6 + .9 * grain) * (.7 + .9 * scuffed);
      s.rough = .95; s.f0 = .02; s.open *= .3;
      let stripes = inside(abs(abs(r.x + r.z * .5) - .012) - .0022, wide) * step(abs(r.z), .3);
      s.albedo = mix(s.albedo, vec3f(.3, .18, .085), stripes);
    }
    case WOOD: {
      let layer = fract((r.y - .099) / .0044); let grain = fbm2(vec2f(r.x * 90., r.z * 5.), 3);
      s.albedo = mix(vec3f(.42, .25, .115), vec3f(.26, .13, .055), step(.55, layer)) * (.75 + .5 * grain); s.rough = .42;
    }
    case METAL: { s.albedo = vec3f(.16); s.f0 = .55; s.rough = .34; }
    case WHEEL: {
      let q = vec2f(abs(r.z) - .335, r.y - .036); let away = length(q); let round = atan2(q.y, q.x);
      // Pale letters round the outer face, so that one sees it turn.
      let letters = step(.35, fract(round * 4.2)) * step(0., sin(round));
      let word = step(.6, abs(rn.x)) * inside(abs(away - .024) - .0035, wide) * letters;
      s.albedo = mix(look.wheel.rgb * mix(1., .72, ramp(.6, .2, abs(rn.x))), vec3f(.7, .62, .5), word * .85);
      s.rough = .3; s.through = look.wheel.rgb * .8; thin = .4;
    }
    default: { s.albedo = vec3f(.6, .58, .54); s.rough = .5; }
  }
  let far = in.at.xy; let open = open_sun(in.p, n, far);
  let seen = open * body_shade(in.p, n, blue(far, vec2f(37., 5.)) * 2. * PI);
  let glow = s.through; s.through = vec3f(0.);
  var lit = light(s, seen, eye);
  // Thin cloth lights up when the sun stands behind it, though the map of the bodies says that it is in the shade.
  let behind = clamp(dot(-n, frame.sun.xyz), 0., 1.);
  lit.color += frame.sun_light.rgb * open * glow / PI * thin * thin * behind * look.before.w;
  return pixel(lit, in.p, in.now, in.old, look.root.w);
}

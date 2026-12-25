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
const LACE = 11u; const LENS = 12u; const STRAP = 13u; const SOCK = 14u; const BUSHING = 15u;

struct Vertex {
  @location(0) p: vec3f,
  @location(1) n: u32,       // as rider-skin.wgsl packs it
  @location(2) was: vec3f,
  @location(3) rest: vec3f,
  @location(4) rest_n: vec2f,
  @location(5) traits: vec4f // stuff / 255, how loose it hangs
}
struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) rest: vec3f,
  @location(3) rest_n: vec3f,
  @location(4) traits: vec2f, // how it bends: -1 in a crease, 1 on a ridge. How loose it hangs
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
  let traits = vec2f(f32(v.n >> 24u) / 127.5 - 1., v.traits.y);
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
// Small creases that the folds are too coarse for: the slope of soft ridges, in the space of the resting body.
fn ridges(p: vec3f) -> f32 {
  let q = p + .35 * noise3(p * .6); let one = 1. - abs(noise3(q) * 2. - 1.);
  let two = 1. - abs(noise3(q * 2.3 + 9.) * 2. - 1.);
  return one * one + .4 * two * two;
}
fn creases(r: vec3f, scale: vec3f, high: f32) -> vec3f {
  let p = r * scale; let e = .12; let here = ridges(p);
  return (vec3f(ridges(p + vec3f(e, 0., 0.)), ridges(p + vec3f(0., e, 0.)), ridges(p + vec3f(0., 0., e))) - here) / e * scale * high;
}
// Share of a pixel, `wide` metres across, that lies inside a shape, and inside a line of some width.
fn inside(d: f32, wide: f32) -> f32 { return clamp(.5 - d / wide, 0., 1.); }
fn line(d: f32, half_width: f32, wide: f32) -> f32 {
  return clamp((min(d + half_width, wide * .5) - max(d - half_width, -wide * .5)) / wide, 0., 1.);
}
// A row of stitches beside a seam: `d` across it, `along` it.
fn stitches(d: f32, along: f32, wide: f32) -> f32 {
  return line(d, .0005, wide) * mix(step(.3, fract(along * 260.)), .7, ramp(.0008, .0022, wide));
}

// A line through six heights that lie `step` apart, the first at `top`.
fn course(xs: array<f32, 6>, top: f32, step: f32, y: f32) -> f32 {
  var bends = xs; let t = clamp((y - top) / step, 0., 4.999); let i = u32(t);
  return mix(bends[i], bends[i + 1u], ramp(0., 1., t - f32(i)));
}
// The mark of the game, printed on the back: a sun low over a road. It is drawn like public/last-light.svg, 64 units
// across, and cut out as a disc. Gives the ink, and how much of it there is in a.
fn printed(at: vec2f) -> vec4f {
  let size = .3; let q = vec2f(at.x, -at.y) / size * 64. + 32.;
  let wide = max(.12, .7 * max(length(dpdx(q)), length(dpdy(q))));
  var ink = mix(vec3f(.025, .042, .107), vec3f(.78, .25, .068), ramp(4., 40., q.y));
  ink = mix(ink, vec3f(.98, .54, .12), inside(length(q - vec2f(32., 31.)) - 14.5, wide));
  let west = q.x / 30.; let east = (q.x - 30.) / 34.;
  let hill = select(mix(mix(37., 41., east), mix(41., 34., east), east), mix(mix(38., 33., west), mix(33., 37., west), west), q.x < 30.);
  ink = mix(ink, vec3f(.013, .009, .015), inside(hill - q.y, wide));
  let left = course(array(34., 29., 27.5, 20., 13., 6.), 37., 5.4, q.y);
  let right = course(array(34., 38., 44., 45., 46., 47.), 37., 5.4, q.y);
  ink = mix(ink, vec3f(.1, .073, .088), inside(max(max(left - q.x, q.x - right), 37. - q.y), wide));
  let middle = course(array(34., 34.6, 35., 32.5, 28.5, 26.), 37., 5.4, q.y);
  ink = mix(ink, vec3f(.95, .5, .1), line((q.x - middle) * .85, .35 + .055 * (q.y - 37.), wide) * step(38.5, q.y));
  return vec4f(ink, inside(length(q - 32.) - 30., wide));
}

// The arm at rest: metres from the shoulder along it.
fn along_arm(r: vec3f) -> f32 { return dot(vec3f(abs(r.x), r.yz) - vec3f(.188, 1.438, -.01), vec3f(.7032, -.7107, -.0226)); }

// Jeans: blue where they are folded away, pale where they rub. Returns the colour, and the thread's share in a.
fn denim(r: vec3f, n: vec3f, bend: f32, wide: f32) -> vec4f {
  let x = abs(r.x); let down = clamp((.96 - r.y) / .92, 0., 1.);
  let u = x - mix(.09, .113, down); let v = r.z - mix(-.008, .006, down);
  let back = ramp(.1, .5, n.z); let before = ramp(.1, .5, -n.z);
  let mottle = fbm2(vec2f(x * 21. + n.z, r.y * 13.), 4);
  // Knees, thighs and the seat rub most, and then every ridge.
  var worn = .5 * before * (1. - ramp(.05, .26, abs(r.y - .72))) + .42 * before * (1. - ramp(.03, .1, abs(r.y - .55)));
  worn += .42 * back * (1. - ramp(.02, .1, length(vec2f(x - .085, r.y - .9)))) + .3 * (1. - ramp(.0, .035, r.y - .066 + .22 * r.z));
  worn = clamp(worn * (.75 + .5 * mottle) + .75 * bend + .1 * (mottle - .5), -.45, 1.);
  let faded = look.jeans.rgb * vec3f(2.7, 2.5, 2.1) + vec3f(.01);
  var color = mix(look.jeans.rgb, faded, max(worn, 0.)) * (1. + .6 * min(worn, 0.));
  // Seams stand up and wear pale beside a dark line: outside and inside the leg, and up the middle.
  let side = ramp(.55, .8, abs(n.x)) * step(r.y, .98);
  color *= 1. - side * (.5 * line(v, .0012, wide) - .2 * line(v - .0045, .0026, wide));
  var thread = side * step(0., u) * stitches(v + .0045, r.y, wide);
  let middle = step(.862, r.y) * step(.3, abs(n.z)); color *= 1. - middle * .5 * line(x, .001, wide);
  thread += middle * stitches(x - .0045, r.y, wide);
  // A patch pocket on each side of the seat, and a cut one on each hip.
  let q = vec2f(x - .084, r.y - .925);
  let pocket = max(max(abs(q.x) - .056 - .1 * q.y, q.y - .066), -q.y - .068 + .42 * abs(q.x));
  color *= 1. - back * (.42 * line(pocket, .0011, wide) - .1 * inside(pocket, wide));
  thread += back * (stitches(pocket + .003, q.x + q.y, wide) + stitches(pocket + .0075, q.x + q.y, wide));
  let hip = length(vec2f(x - .16, r.y - 1.02)) - .085;
  color *= 1. - before * .5 * line(hip, .0012, wide); thread += before * stitches(hip - .004, r.y, wide);
  let hem = r.y - .066 + .22 * r.z;
  thread += stitches(hem - .014, atan2(u, v) * .07, wide); color *= 1. - .25 * line(hem - .0155, .001, wide);
  return vec4f(color, clamp(thread, 0., 1.));
}

@fragment fn fs(in: Point, @builtin(front_facing) front: bool) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p);
  let px = dpdx(in.p); let py = dpdy(in.p); let rx = dpdx(in.rest); let ry = dpdy(in.rest);
  let art = printed(in.rest.xy - vec2f(0., 1.285));
  let r = in.rest; let rn = normalize(in.rest_n); let bend = in.traits.x;
  let wide = max(.0003, .7 * max(length(rx), length(ry)));
  // A big face of the distant rider may be folded over where the cloth itself is not: the way it bends tells which.
  var n = normalize(in.n); let within = !front && dot(n, eye) < .1; if (within) { n = -n; }
  var s = surface(vec3f(.5), n, .8);
  s.open = contact(in.p, n) * (1. - .75 * clamp(-bend, 0., 1.));
  // The inside of a sleeve or a hem sees little of the sky, but the bars in it are not really there.
  if (within) { s.open = .5; }
  var thin = 0.; var soft = 0.; var shine = vec3f(0.);
  switch in.stuff {
    case SHIRT: {
      let cloth = weave(COTTON, r, rn, .06, rx, ry);
      s.albedo = look.shirt.rgb;
      if (!within) { s.albedo = mix(s.albedo, art.rgb * .9 + .012, art.a * look.shirt.a * ramp(.05, .25, rn.z)); }
      let collar = max((1.529 - r.y + .45 * (r.z + .008)) * .912, length(vec2f(r.x, r.z + .008)) - .1);
      let rib = inside(collar - .019, wide);
      let hem = r.y - .945 + .014 * sign(r.z) * ramp(0., .12, abs(r.z)); let cuff = .215 - along_arm(r);
      let arm = step(.25, abs(r.x));
      let sewn = max(stitches(collar - .021, r.x, wide), max(stitches(hem - .02, r.x + r.z, wide),
        arm * max(stitches(cuff - .02, r.z + r.y, wide), stitches(cuff - .025, r.z + r.y, wide))));
      let armhole = line(abs(r.x) - .19 - .35 * max(0., 1.36 - r.y), .0012, wide) * step(1.28, r.y) * (1. - rib);
      s.albedo *= (.8 + .24 * cloth[0].r) * (1. - .28 * sewn) * (1. - .3 * armhole);
      // Two layers of cloth at the edges.
      let edge = max(max(rib, inside(hem - .02, wide)), arm * inside(cuff - .022, wide));
      s.albedo *= 1. - .05 * edge - rib * mix(.24 * step(.5, fract(atan2(r.x, r.z + .008) * 26.)), .12, ramp(.0008, .002, wide));
      let creased = creases(r, vec3f(20.), .0006 * ramp(.006, .002, wide));
      s.normal = dent(n, cloth[1].xyz * .16 + creased, px, py, rx, ry); s.rough = .95; s.f0 = .02;
      thin = (.45 + .55 * in.traits.y) * (1. - .5 * edge); s.through = s.albedo * vec3f(.62, .5, .38);
    }
    case JEANS: {
      let cloth = weave(DENIM, r, rn, .05, rx, ry); let dyed = denim(r, rn, bend, wide);
      s.albedo = dyed.rgb * (.45 + .85 * cloth[0].r); s.albedo = mix(s.albedo, vec3f(.27, .16, .08), dyed.a * .7);
      // Denim creases most behind the knee, at the hip and where it piles up on the shoe.
      let joint = max(1. - ramp(.03, .17, abs(r.y - .56)), max(1. - ramp(.03, .16, abs(r.y - .88)), 1. - ramp(.1, .3, r.y)));
      let creased = creases(r, vec3f(17., 34., 17.), .0011 * (.35 + joint) * ramp(.006, .002, wide));
      s.normal = dent(n, cloth[1].xyz * .3 + creased, px, py, rx, ry); s.rough = .95; s.f0 = .02;
    }
    case SKIN: {
      let tone = fbm2(r.xy * 60. + r.z * 40., 3); let head = step(1.5, r.y) * step(abs(r.x), .1);
      s.albedo = vec3f(.425, .262, .19) * (.86 + .28 * tone);
      // Redder lips, and the shade of a beard on the jaw.
      let lips = head * inside(length(vec2f(r.x, (r.y - 1.617) * 2.6)) - .024, .008) * step(r.z, -.12);
      let beard = head * ramp(1.66, 1.63, r.y) * ramp(1.555, 1.575, r.y) * ramp(-.03, -.07, r.z);
      s.albedo *= mix(vec3f(1.), vec3f(.86, .62, .6), lips) * mix(vec3f(1.), vec3f(.76, .77, .8), beard * (1. - lips));
      s.rough = .55; soft = 1.;
    }
    case GLOVE: {
      // Leather over the palm and fingers, stretch cloth on the back, a strap at the wrist.
      let t = along_arm(r); let palm = ramp(-.1, .25, dot(rn, vec3f(-.78 * sign(r.x), -.62, -.06)));
      let strap = inside(abs(t - .522) - .013, wide); let grain = noise2(r.xy * 700.);
      s.albedo = mix(vec3f(.02, .021, .023), vec3f(.034, .031, .028), palm) * (.7 + .6 * grain);
      s.albedo = mix(s.albedo, vec3f(.05, .048, .045) * (.8 + .4 * step(.5, fract(t * 420.))), strap);
      let guard = (1. - palm) * inside(abs(t - .622) - .011, wide); s.albedo = mix(s.albedo, look.line.rgb * .8, guard * .8);
      s.albedo *= 1. - .5 * line(abs(t - .522) - .014, .001, wide); s.rough = mix(.72, .5, palm);
    }
    case SHOE: {
      let sole = inside(r.y - .0312, wide); let x = abs(r.x) - .116;
      // Suede at the toe, the eyelets and the heel, canvas between them, and a rubber sole.
      let toe = inside(r.z + .148 + 8. * x * x, wide);
      let eyelets = inside(abs(abs(x) - .034) - .011, wide) * step(r.z, -.025) * step(.35, rn.y);
      let heel = inside(.045 - r.z + .3 * (r.y - .06), wide); let suede = max(toe, max(eyelets, heel));
      let nap = noise2(r.zy * 900. + r.x * 500.);
      s.albedo = mix(vec3f(.03, .032, .037), vec3f(.05, .046, .043), suede) * (.72 + .56 * nap);
      let edge = max(line(r.z + .148 + 8. * x * x, .0008, wide), line(.045 - r.z + .3 * (r.y - .06), .0008, wide));
      s.albedo *= 1. - .5 * edge;
      let flank = step(.55, abs(rn.x)) * step(-.095, r.z) * step(r.z, .04);
      s.albedo = mix(s.albedo, vec3f(.5, .47, .42), inside(abs(r.y - .058 - .16 * (r.z + .02)) - .0045, wide) * flank);
      let rubber = vec3f(.56, .53, .47) * (.85 + .2 * fbm2(vec2f(atan2(x, r.z + .07) * 20., r.y * 90.), 3));
      s.albedo = mix(s.albedo, rubber * (1. - .55 * line(r.y - .022, .0012, wide)), sole); s.rough = mix(.88, .55, sole);
      if (r.y < .003) { s.albedo = vec3f(.2, .12, .07); }
    }
    case LACE: { s.albedo = vec3f(.58, .56, .52) * (.75 + .3 * step(.5, fract((r.x + r.z) * 420.))); s.rough = .9; }
    case SOCK: {
      let rib = step(.5, fract(atan2(abs(r.x) - .113, r.z - .012) * 22.));
      s.albedo = vec3f(.6, .59, .56) * (1. - .22 * mix(rib, .5, ramp(.0008, .002, wide))); s.rough = .95; s.f0 = .02;
    }
    case HELMET: {
      let x = abs(r.x); let w = max(.0003, abs(rx.x) + abs(ry.x)); let q = r - vec3f(0., 1.704, -.054);
      s.albedo = mix(look.helmet.rgb, look.stripe.rgb, inside(abs(x - .021) - .0115, w));
      s.albedo = mix(s.albedo, look.line.rgb, inside(abs(x - .042) - .0035, w)); s.rough = .16; s.f0 = .05;
      let turn = abs(atan2(q.x, -q.z)); let rim = 1.745 - .113 * ramp(.66, 1.44, turn) - .012 * ramp(1.9, 3.1, turn);
      let rubber = inside(r.y - rim - .0045, wide);
      // Three vents over the brow, and two rows behind the crown.
      let brow = length(max(abs(vec2f(x - .052 * step(.026, x), q.z + .098)) - vec2f(.0035, .012), vec2f(0.))) - .0045;
      let crown = length(max(abs(vec2f(x - .062, abs(q.z - .045) - .03)) - vec2f(.0025, .011), vec2f(0.))) - .0045;
      let vent = inside(min(brow, crown), wide) * step(.03, q.y);
      s.albedo = mix(s.albedo, vec3f(.01), max(rubber, vent)); s.rough = mix(s.rough, .8, max(rubber, vent));
      s.f0 *= 1. - .7 * max(rubber, vent);
      s.open *= 1. - .8 * vent;
      if (within || dot(rn, q) < 0.) { s.albedo = vec3f(.025) * (.7 + .6 * noise2(r.xz * 600.)); s.rough = .95; s.f0 = .02; }
    }
    case LENS: {
      // A smoked lens with a thin coat that mirrors warm light above and blue below, in a dull black frame.
      let rim = max(inside(1.7055 - r.y, wide), step(-.075, r.z));
      s.albedo = mix(vec3f(.005), vec3f(.018), rim); s.rough = mix(.07, .5, rim);
      let coat = mix(vec3f(.03, .08, .15), vec3f(.3, .13, .04), ramp(1.668, 1.698, r.y)) * (1. - rim);
      shine = coat * reflected(reflect(-eye, n), .07);
    }
    case STRAP: { s.albedo = vec3f(.022) * (.6 + .8 * step(.5, fract((r.y + r.z) * 330.))); s.rough = .85; }
    case GRIP: {
      let grain = hash21(floor(r.xz * 700.)); let scuffed = fbm2(r.xz * vec2f(30., 14.), 4);
      s.albedo = vec3f(.011, .0112, .012) * (.6 + .9 * grain) * (.7 + .9 * scuffed);
      s.rough = .95; s.f0 = .02;
      let stripes = inside(abs(abs(r.x + r.z * .5) - .012) - .0022, wide) * step(abs(r.z), .3);
      s.albedo = mix(s.albedo, vec3f(.3, .18, .085), stripes);
    }
    case WOOD: {
      let layer = fract((r.y - .099) / .0044); let grain = fbm2(vec2f(r.x * 90., r.z * 5.), 3);
      s.albedo = mix(vec3f(.42, .25, .115), vec3f(.26, .13, .055), step(.55, layer)) * (.75 + .5 * grain); s.rough = .42;
    }
    case METAL: { s.albedo = vec3f(.16); s.f0 = .55; s.rough = .34; }
    case BUSHING: { s.albedo = vec3f(.5, .16, .03); s.rough = .4; }
    case WHEEL: {
      let q = vec2f(abs(r.z) - .335, r.y - .036); let away = length(q); let round = atan2(q.y, q.x);
      // Pale letters round the outer face, so that one sees it turn.
      let letters = step(.35, fract(round * 4.2)) * step(0., sin(round));
      let word = step(.6, abs(rn.x)) * inside(abs(away - .0255) - .003, wide) * letters;
      s.albedo = mix(look.wheel.rgb * mix(1., .72, ramp(.6, .2, abs(rn.x))), vec3f(.7, .62, .5), word * .85);
      s.rough = .3; s.through = look.wheel.rgb * .8; thin = .4;
    }
    default: {
      // Dark plastic, scraped pale by the road.
      let scraped = ramp(.45, .75, fbm2(r.xy * vec2f(260., 90.), 3));
      s.albedo = mix(vec3f(.045, .046, .05), vec3f(.2, .19, .18), scraped); s.rough = .6;
    }
  }
  let far = in.at.xy; let open = steady_sun(in.p, n, far);
  var seen = open * body_shade(in.p, n, blue(far, vec2f(37., 5.)) * 2. * PI);
  // Light that only brushes a cloth would break into flecks and hard drips on its folds.
  if (in.stuff <= JEANS) { seen *= ramp(0., .32, dot(n, frame.sun.xyz)); }
  let glow = s.through; s.through = vec3f(0.);
  var lit = light(s, seen, eye);
  // The sky alone lights the shade, and its full blue would make a white shirt look like a blue one.
  let sky = ambient(n); let paler = .35 * (luma(sky) - sky) * s.albedo * s.open;
  lit.color += shine + paler; lit.soft += shine + paler;
  let nl = dot(n, frame.sun.xyz); let behind = clamp(-nl, 0., 1.);
  // Light wanders under the skin and comes out red a little past the edge of the shade.
  let bled = clamp((nl + vec3f(.23, .1, .06)) / (1. + vec3f(.23, .1, .06)), vec3f(0.), vec3f(1.)) - max(nl, 0.);
  lit.color += soft * frame.sun_light.rgb * mix(seen, open, .25) * s.albedo / PI * bled;
  // Thin cloth lights up when the sun stands behind it, though the map of the bodies says that it is in the shade.
  lit.color += frame.sun_light.rgb * open * glow / PI * thin * thin * behind * look.before.w;
  return pixel(lit, in.p, in.now, in.old, -look.root.w);
}

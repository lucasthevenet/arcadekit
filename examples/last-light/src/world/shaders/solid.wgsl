// Copies of plain meshes. The kind stored in each vertex picks how its surface answers light.
struct Vertex {
  @location(0) p: vec3f,
  @location(1) n: vec4f,      // w: twigs along a card of leaves, less one
  @location(2) color: vec4f,  // square root of the albedo. a: how far out in its crown a leaf grows, 1 without a crown
  @location(3) traits: vec4f, // rough, sway, open, kind / 255 with 8 / 255 more on what gives way
  @location(4) uv: vec2f,
  @location(5) x: vec4f,      // rows of the copy's matrix
  @location(6) y: vec4f,
  @location(7) z: vec4f,
  @location(8) tint: vec4f    // multiplies the albedo. a: light the lamps give, or how far leaves have come or gone
}
struct Before { @location(9) x: vec4f, @location(10) y: vec4f, @location(11) z: vec4f }
struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) color: vec3f,
  @location(3) traits: vec3f,
  @location(4) @interpolate(flat) kind: u32,
  @location(5) uv: vec2f,
  @location(6) now: vec4f,
  @location(7) was: vec4f,
  @location(8) @interpolate(flat) lamp: f32,
  @location(9) own: vec3f,    // the place on the mesh itself, so that a pattern turns with it
  @location(10) @interpolate(flat) leaf: vec2f // the sun that its own crown leaves to a leaf, and twigs along a card
}

// A crown is a ball that thins out the sun on its way to a leaf. `out` runs from 0 in its heart to 1 at its rim.
fn crowned(n: vec3f, out: f32) -> f32 {
  if (out > .995) { return 1.; }
  let c = dot(n, frame.sun.xyz); let path = sqrt(max(0., 1. - out * out * (1. - c * c))) - out * c;
  return exp(-2.3 * path);
}

fn kind_of(traits: vec4f) -> u32 { return u32(traits.w * 255. + .5) & 7u; }
fn put(p: vec3f, x: vec4f, y: vec4f, z: vec4f) -> vec3f { let q = vec4f(p, 1.); return vec3f(dot(x, q), dot(y, q), dot(z, q)); }
// How far something goes down that may only be so high.
fn sinks(high: f32, room: f32) -> f32 { return high - room * (1. - exp(-high / room)); }
// Brush and ferns are pressed down where they would hide a fallen rider, and spread as they give way.
fn bowed(p: vec3f, root: vec3f) -> vec3f {
  let here = sight(p.xz); let way = p.xz - root.xz; let out = length(way);
  let land = root.y + climbs(p.xz - frame.down.xz) - climbs(root.xz - frame.down.xz); let high = max(p.y - land, 0.);
  // The heart of a plant holds against it, and what is not in the way itself goes down half as far as the rest.
  let gone = max(sinks(high, max(here.high - land, max(.2 - .35 * out, .05))) * here.minds,
    sinks(high, .4) * sight(root.xz).minds * ramp(1.5, 1., out));
  let aside = way * .35 + here.aside * .25;
  return p + vec3f(aside.x, -1., aside.y) * gone;
}
// Bend with the wind.
fn sway(stiff: vec3f, root: vec3f, traits: vec4f, seconds: f32) -> vec3f {
  let amount = traits.y; if (amount == 0.) { return stiff; }
  var p = stiff; if (frame.down.w > 0. && traits.w * 255. > 7.5) { p = bowed(stiff, root); }
  let phase = dot(root.xz, vec2f(.21, .17)); let high = p.y - root.y;
  let gust = .55 + .45 * sin(seconds * .9 - dot(p.xz, frame.wind.xy) * .12 + phase);
  let shake = sin(seconds * 5.3 + phase * 7. + p.x * 2.1) + .6 * sin(seconds * 8.1 + p.z * 3.3);
  let push = frame.wind.xy * (gust * (.35 + frame.wind.w * .4) + shake * .05) * amount * min(high, 6.) * .16;
  return p + vec3f(push.x, -dot(push, push) * .3, push.y);
}
fn point(v: Vertex, was: vec3f) -> Point {
  let root = vec3f(v.x.w, v.y.w, v.z.w);
  let p = sway(put(v.p, v.x, v.y, v.z), root, v.traits, frame.eye.w);
  let old = sway(was, root, v.traits, frame.eye.w - max(frame.up.w, 0.));
  let n = normalize(vec3f(dot(v.x.xyz, v.n.xyz), dot(v.y.xyz, v.n.xyz), dot(v.z.xyz, v.n.xyz)));
  return Point(frame.clip * vec4f(p, 1.), p, n, v.color.rgb * v.color.rgb * v.tint.rgb, v.traits.xyz,
    kind_of(v.traits), v.uv, frame.steady * vec4f(p, 1.), frame.before * vec4f(old, 1.), v.tint.a, v.p,
    vec2f(crowned(n, v.color.a), v.n.w * 32767. + 1.));
}
@vertex fn vs(v: Vertex) -> Point { return point(v, put(v.p, v.x, v.y, v.z)); }
@vertex fn moving(v: Vertex, b: Before) -> Point { return point(v, put(v.p, b.x, b.y, b.z)); }
fn shaded(v: Vertex) -> vec4f {
  return frame.clip * vec4f(sway(put(v.p, v.x, v.y, v.z), vec3f(v.x.w, v.y.w, v.z.w), v.traits, frame.eye.w), 1.);
}
@vertex fn shade(v: Vertex) -> @builtin(position) vec4f { return shaded(v); }

// Read a material on the three planes of the mesh, weighted by which way it faces.
fn wrap(layer: i32, p: vec3f, n: vec3f, size: f32, px: vec3f, py: vec3f) -> array<vec4f, 2> {
  var w = pow(abs(n), vec3f(4.)); w /= w.x + w.y + w.z; let q = p / size;
  let dx = px / size; let dy = py / size;
  let color = textureSampleGrad(materials, tiled, q.zy, layer, dx.zy, dy.zy) * w.x
    + textureSampleGrad(materials, tiled, q.xz, layer, dx.xz, dy.xz) * w.y
    + textureSampleGrad(materials, tiled, q.xy, layer, dx.xy, dy.xy) * w.z;
  let relief = textureSampleGrad(reliefs, tiled, q.zy, layer, dx.zy, dy.zy) * w.x
    + textureSampleGrad(reliefs, tiled, q.xz, layer, dx.xz, dy.xz) * w.y
    + textureSampleGrad(reliefs, tiled, q.xy, layer, dx.xy, dy.xy) * w.z;
  return array(color, relief);
}
struct Slopes { own_x: vec3f, own_y: vec3f, uv_x: vec2f, uv_y: vec2f } // how far the next pixel is on the mesh
// A card of leaves carries a twig with leaves on both sides, broad or slender. `side` tells the halves of a leaf apart.
struct Leaf { cover: f32, side: f32, luck: f32 }
fn twig(uv: vec2f, soft: f32, slender: f32, seed: f32) -> Leaf {
  let pairs = floor(mix(5., 10., slender)); let bow = (fract(seed * 97.) - .5) * .3;
  let x = uv.x - .5 - bow * uv.y * (1. - uv.y) * 2.; let hand = step(0., x); let out = abs(x); let rise = mix(.75, 1.2, slender);
  let stem = ramp(soft, 0., out - .008) * step(uv.y, .85);
  let row = floor((uv.y - out * rise) * pairs - .5 * hand); let luck = hash21(vec2f(row * 2. + hand, seed * 255.));
  // Some leaves have fallen, and no two are of the same length.
  if (row < 0. || row >= pairs || luck > .88) { return Leaf(stem, 1., .2); }
  let start = (row + .5 * hand + .42 + .16 * fract(luck * 7.)) / pairs;
  let t = out / (mix(.44, .36, slender) * (.55 + .5 * luck) * (1. - .4 * row / pairs));
  let away = (uv.y - out * rise - start) / sqrt(1. + rise * rise);
  let wide = mix(.33, .26, slender) / pairs * sqrt(clamp(t, 0., 1.)) * (1. - t) * 2.6;
  return Leaf(max(select(0., ramp(-soft, soft, wide - abs(away)), t < 1.), stem), sign(away), luck);
}
// The same with `count` twigs along the card and across it, so that leaves stay small on the few large cards of far plants.
fn twigs(uv: vec2f, soft: f32, slender: f32, seed: f32, count: f32) -> Leaf {
  if (count < 1.5) { return twig(uv, soft, slender, seed); }
  let q = uv * count; let id = min(floor(q), vec2f(count - 1.)); let luck = hash22(id + seed * 255.);
  var at = q - id; if (luck.x > .5) { at = at.yx; } if (luck.y > .5) { at.y = 1. - at.y; }
  return twig(at, soft * count, slender, fract(seed + luck.x));
}
fn finish(in: Point, front: bool, slope: Slopes, leaf: Leaf) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p);
  var n = normalize(in.n); if (!front && in.kind != 4u) { n = -n; }
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  var s = surface(in.color, n, in.traits.x); s.open = in.traits.z;
  var glow = vec3f(0.); var lit_at = in.p;
  switch in.kind {
    case 1u: { s.f0 = .05; s.rough = min(s.rough, .28); }
    case 2u: { s.albedo *= .3; s.f0 = .06; s.rough = .03; }
    case 3u: { s.rough = .15; glow = in.color * in.lamp; }
    case 4u: {
      // Far leaves are too small to tell apart, so what sets one off from the next fades.
      let apart = 1. - .6 * ramp(30., 150., distance(frame.eye.xyz, in.p));
      s.albedo *= mix(1., mix(.7, 1.35, leaf.luck), apart); s.rough = .7; s.f0 = .02;
      // Light that falls through a leaf takes on its colour once more.
      let hue = s.albedo / max(max(s.albedo.r, s.albedo.g), max(s.albedo.b, 1e-4));
      s.through = s.albedo * sqrt(hue) * vec3f(1.15, 1.15, .85) * (.3 + .9 * in.traits.z);
      s.normal = normalize(n + (side * leaf.side * .4 + up * (leaf.luck - .5) * .7) * apart);
      // A crown lets some sun through, most of it at its rim, where one looks past few leaves.
      // So the shade is asked for nearer to the sun.
      let rim = 1. - abs(dot(n, eye)); lit_at += frame.sun.xyz * (.06 + .4 * in.traits.z + select(.6, 1.8, in.leaf.x == 1.) * rim * rim);
    }
    case 5u: { s.f0 = clamp(luma(in.color), .2, .9); s.albedo *= .25; }
    case 6u: {
      let rock = wrap(ROCK, in.own, abs(n), 3., slope.own_x, slope.own_y); s.albedo *= rock[0].rgb * rock[0].rgb * 3.2;
      s.normal = lean(n, side, up, (rock[1].rg * 2. - 1.) * .9); s.rough = rock[1].b; s.open *= rock[1].a;
    }
    case 7u: {
      let bark = textureSampleGrad(materials, tiled, in.uv, BARK, slope.uv_x, slope.uv_y);
      let relief = textureSampleGrad(reliefs, tiled, in.uv, BARK, slope.uv_x, slope.uv_y);
      s.albedo *= bark.rgb * bark.rgb * 6.; s.normal = lean(n, side, up, (relief.rg * 2. - 1.) * .8);
      s.rough = relief.b; s.open *= relief.a;
    }
    default: {}
  }
  var lit = light(s, sunshine(lit_at, n, in.at.xy) * in.leaf.x, eye); lit.color += glow;
  return pixel(lit, in.p, in.now, in.was, 1.);
}
fn slopes(in: Point) -> Slopes { return Slopes(dpdx(in.own), dpdy(in.own), dpdx(in.uv), dpdy(in.uv)); }

@fragment fn fs(in: Point, @builtin(front_facing) front: bool) -> Pixel { return finish(in, front, slopes(in), Leaf(1., 0., .5)); }
@fragment fn leaves(in: Point, @builtin(front_facing) front: bool) -> Pixel {
  let slope = slopes(in); var leaf = Leaf(1., 0., .5); let ray = frame.eye.xyz - in.p; let away = length(ray);
  let edge = abs(dot(normalize(cross(dpdx(in.p), dpdy(in.p))), ray)) / away;
  var shown = !faded(in.lamp, in.at.xy) && away > .35 + .8 * blue(in.at.xy, vec2f(31., 13.));
  if (in.kind == 4u && in.uv.x > 0.) {
    leaf = twigs(in.uv, .5 * (length(slope.uv_x) + length(slope.uv_y)), in.traits.x, in.traits.z, in.leaf.y);
    // A card seen from its edge is a sliver that no leaf looks like.
    shown = shown && leaf.cover * ramp(.05, .28, edge) > blue(in.at.xy, vec2f(3., 47.));
  }
  if (in.kind == 4u) { shown = shown && stays(in.p) > blue(in.at.xy, vec2f(43., 17.)); }
  if (!shown) { discard; return Pixel(vec4f(0.), vec4f(0.)); }
  return finish(in, front, slope, leaf);
}
// Two levels of detail share the pixels while one takes over from the other: the one that goes keeps those below its
// share, and the one that comes, whose share is given below zero, keeps the rest.
fn faded(share: f32, pixel: vec2f) -> bool {
  let mark = blue(pixel, vec2f(21., 9.)); return select((mark < -share), (mark >= share), share > 0.);
}

struct Card {
  @builtin(position) at: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) traits: vec4f,
  @location(2) @interpolate(flat) twigs: f32
}
@vertex fn shade_leaves(v: Vertex) -> Card { return Card(shaded(v), v.uv, v.traits, v.n.w * 32767. + 1.); }
@fragment fn cut(in: Card) {
  if (kind_of(in.traits) == 4u && in.uv.x > 0. && twigs(in.uv, .01, in.traits.x, in.traits.z, in.twigs).cover < .5) { discard; }
}

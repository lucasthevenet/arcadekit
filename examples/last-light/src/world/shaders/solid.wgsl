// Copies of plain meshes. The kind stored in each corner picks how its surface answers light. Follows solid-corner.wgsl,
// twig.wgsl, sight.wgsl and surfaces.wgsl.
struct Point {
  p: vec3f,
  n: vec3f,      // as the mesh says, also seen from behind
  front: bool,
  paint: vec4f,  // the albedo. a: how far out in its crown a leaf grows, 1 without a crown
  traits: vec4f, // rough, sway, open, kind / 255 with 8 / 255 more on what gives way
  kind: u32,
  uv: vec2f,
  own: vec3f,    // the place on the mesh itself, so that a pattern turns with it
  lamp: f32,     // light the lamps give, or how far leaves have come or gone
  twigs: f32     // how many lie along a card of leaves
}

// A crown is a ball that thins out the sun on its way to a leaf. `out` runs from 0 in its heart to 1 at its rim.
fn crowned(n: vec3f, out: f32) -> f32 {
  if (out > .995) { return 1.; }
  let c = dot(n, frame.sun); let path = sqrt(max(0., 1. - out * out * (1. - c * c))) - out * c;
  return exp(-2.3 * path);
}

// Read a material on the three planes of the mesh, weighted by which way it faces.
fn wrap(layer: i32, p: vec3f, n: vec3f, size: f32, px: vec3f, py: vec3f) -> Look {
  var w = pow(abs(n), vec3f(4.)); w /= w.x + w.y + w.z; let q = p / size; let dx = px / size; let dy = py / size;
  let a = look(layer, q.zy, dx.zy, dy.zy); let b = look(layer, q.xz, dx.xz, dy.xz); let c = look(layer, q.xy, dx.xy, dy.xy);
  return Look(a.color * w.x + b.color * w.y + c.color * w.z, a.relief * w.x + b.relief * w.y + c.relief * w.z);
}
struct Slopes { own_x: vec3f, own_y: vec3f, uv_x: vec2f, uv_y: vec2f } // how far the next pixel is on the mesh
fn finish(in: Point, slope: Slopes, leaf: Leaf) -> vec3f {
  let eye = normalize(frame.eye - in.p); let crown = crowned(normalize(in.n), in.paint.a);
  var n = normalize(in.n); if (!in.front && in.kind != 4u) { n = -n; }
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  var s = surface(in.paint.rgb, n, in.traits.x); s.open = in.traits.z;
  var glow = vec3f(0.); var lit_at = in.p;
  switch in.kind {
    case 1u: { s.f0 = .05; s.rough = min(s.rough, .28); }
    case 2u: { s.albedo *= .3; s.f0 = .06; s.rough = .03; }
    case 3u: { s.rough = .15; glow = in.paint.rgb * in.lamp; }
    case 4u: {
      // Far leaves are too small to tell apart, so what sets one off from the next fades.
      let apart = 1. - .6 * ramp(30., 150., distance(frame.eye, in.p));
      s.albedo *= mix(1., mix(.7, 1.35, leaf.luck), apart); s.rough = .7; s.f0 = .02;
      // Light that falls through a leaf takes on its colour once more.
      let hue = s.albedo / max(max(s.albedo.r, s.albedo.g), max(s.albedo.b, 1e-4));
      s.through = s.albedo * sqrt(hue) * vec3f(1.15, 1.15, .85) * (.3 + .9 * in.traits.z);
      s.normal = normalize(n + (side * leaf.side * .4 + up * (leaf.luck - .5) * .7) * apart);
      // A crown lets some sun through, most of it at its rim, where one looks past few leaves.
      // So the shade is asked for nearer to the sun.
      let rim = 1. - abs(dot(n, eye)); lit_at += frame.sun * (.06 + .4 * in.traits.z + select(.6, 1.8, crown == 1.) * rim * rim);
    }
    case 5u: { s.f0 = clamp(luma(in.paint.rgb), .2, .9); s.albedo *= .25; }
    case 6u: {
      let rock = wrap(ROCK, in.own, abs(n), 3., slope.own_x, slope.own_y); s.albedo *= rock.color.rgb * 3.2;
      s.normal = lean(n, side, up, (rock.relief.rg * 2. - 1.) * .9); s.rough = rock.relief.b; s.open *= rock.relief.a;
    }
    case 7u: {
      let bark = look(BARK, in.uv, slope.uv_x, slope.uv_y);
      s.albedo *= bark.color.rgb * 6.; s.normal = lean(n, side, up, (bark.relief.rg * 2. - 1.) * .8);
      s.rough = bark.relief.b; s.open *= bark.relief.a;
    }
    default: {}
  }
  var lit = light(s, sunshine(lit_at, n, at_pixel) * crown, eye); lit.color += glow;
  return pixel(lit, in.p, THING);
}
fn slopes(in: Point) -> Slopes { return Slopes(dpdx(in.own), dpdy(in.own), dpdx(in.uv), dpdy(in.uv)); }

fn solid(in: Point) -> vec3f { return finish(in, slopes(in), Leaf(1., 0., .5)); }
fn leaves(in: Point) -> vec3f {
  let slope = slopes(in); var leaf = Leaf(1., 0., .5); let ray = frame.eye - in.p; let away = length(ray);
  let edge = abs(dot(normalize(cross(dpdx(in.p), dpdy(in.p))), ray)) / away;
  var shown = !faded(in.lamp, at_pixel) && away > .35 + .8 * blue(at_pixel, vec2f(31., 13.));
  if (in.kind == 4u && in.uv.x > 0.) {
    leaf = twigs(in.uv, .5 * (length(slope.uv_x) + length(slope.uv_y)), in.traits.x, in.traits.z, in.twigs);
    // A card seen from its edge is a sliver that no leaf looks like.
    shown = shown && leaf.cover * ramp(.05, .28, edge) > blue(at_pixel, vec2f(3., 47.));
  }
  if (in.kind == 4u) { shown = shown && stays(in.p) > blue(at_pixel, vec2f(43., 17.)); }
  if (!shown) { discard; return vec3f(0.); }
  return finish(in, slope, leaf);
}
fn faded(share: f32, pixel: vec2f) -> bool {
  let mark = blue(pixel, vec2f(21., 9.)); return select((mark < -share), (mark >= share), share > 0.);
}

// Copies of plain meshes. The kind stored in each vertex picks how its surface answers light.
struct Vertex {
  @location(0) p: vec3f,
  @location(1) n: vec4f,
  @location(2) color: vec4f,  // square root of the albedo
  @location(3) traits: vec4f, // rough, sway, open, kind / 255
  @location(4) uv: vec2f,
  @location(5) x: vec4f,      // rows of the copy's matrix
  @location(6) y: vec4f,
  @location(7) z: vec4f,
  @location(8) tint: vec4f    // multiplies the albedo. a: light the lamps give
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
  @location(9) own: vec3f     // the place on the mesh itself, so that a pattern turns with it
}

fn put(p: vec3f, x: vec4f, y: vec4f, z: vec4f) -> vec3f { let q = vec4f(p, 1.); return vec3f(dot(x, q), dot(y, q), dot(z, q)); }
// Bend with the wind, and away from the air a rider or a car drags along.
fn sway(p: vec3f, root: vec3f, amount: f32, seconds: f32) -> vec3f {
  if (amount == 0.) { return p; }
  let phase = dot(root.xz, vec2f(.21, .17)); let high = p.y - root.y;
  let gust = .55 + .45 * sin(seconds * .9 - dot(p.xz, frame.wind.xy) * .12 + phase);
  let shake = sin(seconds * 5.3 + phase * 7. + p.x * 2.1) + .6 * sin(seconds * 8.1 + p.z * 3.3);
  let push = frame.wind.xy * (gust * (.35 + frame.wind.w * .4) + shake * .05) * amount * min(high, 6.) * .16;
  return p + vec3f(push.x, -dot(push, push) * .3, push.y);
}
fn point(v: Vertex, was: vec3f) -> Point {
  let root = vec3f(v.x.w, v.y.w, v.z.w);
  let p = sway(put(v.p, v.x, v.y, v.z), root, v.traits.y, frame.eye.w);
  let old = sway(was, root, v.traits.y, frame.eye.w - max(frame.up.w, 0.));
  let n = normalize(vec3f(dot(v.x.xyz, v.n.xyz), dot(v.y.xyz, v.n.xyz), dot(v.z.xyz, v.n.xyz)));
  return Point(frame.clip * vec4f(p, 1.), p, n, v.color.rgb * v.color.rgb * v.tint.rgb, v.traits.xyz,
    u32(v.traits.w * 255. + .5), v.uv, frame.steady * vec4f(p, 1.), frame.before * vec4f(old, 1.), v.tint.a, v.p);
}
@vertex fn vs(v: Vertex) -> Point { return point(v, put(v.p, v.x, v.y, v.z)); }
@vertex fn moving(v: Vertex, b: Before) -> Point { return point(v, put(v.p, b.x, b.y, b.z)); }
@vertex fn shade(v: Vertex) -> @builtin(position) vec4f {
  return frame.clip * vec4f(sway(put(v.p, v.x, v.y, v.z), vec3f(v.x.w, v.y.w, v.z.w), v.traits.y, frame.eye.w), 1.);
}

// Read a material on the three planes of the mesh, weighted by which way it faces.
fn wrap(layer: i32, p: vec3f, n: vec3f, size: f32, px: vec3f, py: vec3f) -> array<vec4f, 2> {
  var w = pow(abs(n), vec3f(4.)); w /= w.x + w.y + w.z; let q = p / size;
  let dx = px / size; let dy = py / size;
  let color = textureSampleGrad(materials, tiled, q.zy, layer, dx.zy, dy.zy) * w.x + textureSampleGrad(materials, tiled, q.xz, layer, dx.xz, dy.xz) * w.y + textureSampleGrad(materials, tiled, q.xy, layer, dx.xy, dy.xy) * w.z;
  let relief = textureSampleGrad(reliefs, tiled, q.zy, layer, dx.zy, dy.zy) * w.x + textureSampleGrad(reliefs, tiled, q.xz, layer, dx.xz, dy.xz) * w.y + textureSampleGrad(reliefs, tiled, q.xy, layer, dx.xy, dy.xy) * w.z;
  return array(color, relief);
}
@fragment fn fs(in: Point, @builtin(front_facing) front: bool) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p);
  var n = normalize(in.n); if (!front) { n = -n; }
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  var s = surface(in.color, n, in.traits.x); s.open = in.traits.z;
  var glow = vec3f(0.);
  // Slopes have to be taken before the branch.
  let ox = dpdx(in.own); let oy = dpdy(in.own); let ux = dpdx(in.uv); let uy = dpdy(in.uv);
  switch in.kind {
    case 1u: { s.f0 = .05; s.rough = min(s.rough, .28); }
    case 2u: { s.albedo *= .3; s.f0 = .06; s.rough = .03; }
    case 3u: { s.rough = .15; glow = in.color * in.lamp; }
    case 4u: { s.through = in.color * vec3f(.75, .8, .45); s.normal = normalize(n + eye * .15); }
    case 5u: { s.f0 = clamp(luma(in.color), .2, .9); s.albedo *= .25; }
    case 6u: {
      let rock = wrap(ROCK, in.own, abs(n), 3., ox, oy); s.albedo *= rock[0].rgb * rock[0].rgb * 3.2;
      s.normal = lean(n, side, up, (rock[1].rg * 2. - 1.) * .9); s.rough = rock[1].b; s.open *= rock[1].a;
    }
    case 7u: {
      let bark = textureSampleGrad(materials, tiled, in.uv, BARK, ux, uy); let relief = textureSampleGrad(reliefs, tiled, in.uv, BARK, ux, uy);
      s.albedo *= bark.rgb * bark.rgb * 6.; s.normal = lean(n, side, up, (relief.rg * 2. - 1.) * .8); s.rough = relief.b; s.open *= relief.a;
    }
    default: {}
  }
  var lit = light(s, sunshine(in.p, n, in.at.xy), eye); lit.color += glow; 
  return pixel(lit, in.p, in.now, in.was, 1.);
}

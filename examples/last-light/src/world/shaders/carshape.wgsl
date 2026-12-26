// The windows, seams and mouldings of a car: shapes that lie on its sides.
// cars.ts lays out what belongs to a model: its second paint and how many shapes it has, two wheel openings as z, y and
// radius, the wipers as where both turn, x and x, their height and how far they reach, and then four lines for each
// shape. Those hold the direction that leaves the shape and its distance, and in w: round, side, style, trim.
var<private> model: u32;
fn sheet(i: u32) -> vec4f { return tables.models.read.line(model + i); }
fn shapes() -> u32 { return u32(sheet(0u).w); }
fn edges_of(i: u32) -> array<vec4f, 4> {
  let k = 4u + i * 4u; return array(sheet(k), sheet(k + 1u), sheet(k + 2u), sheet(k + 3u));
}

// Finishes of the mesh, and styles of the shapes.
const PLAIN = 0u; const PAINT = 1u; const CHROME = 2u; const HEADLAMP = 3u; const TAILLAMP = 4u; const SIGNAL = 5u; const PLATE = 6u; const STRAW = 7u;
const WINDOW = 0u; const HATCH = 1u; const SEAM = 2u; const STRIP = 3u; const RECESS = 4u; const TONE = 5u; const WOOD = 6u;

const UNDER = 4u; // the floor pan, which nobody paints
fn side_of(uv: vec2f) -> u32 { return array<u32, 6>(0u, 0u, 1u, 2u, 3u, UNDER)[u32(uv.x * 7. + .5)]; }
fn on_side(side: u32, p: vec3f) -> vec2f { return select(select(p.xy, p.zy, side == 0u), p.xz, side == 3u); }
fn off_side(side: u32, way: vec2f) -> vec3f { return select(select(vec3f(way, 0.), vec3f(0., way.yx), side == 0u), vec3f(way.x, 0., way.y), side == 3u); }
// xy: the shortest way out of the shape, z: how far outside a point is.
fn reach(e: array<vec4f, 4>, q: vec2f) -> vec3f {
  let a = vec4f(dot(e[0].xy, q) - e[0].z, dot(e[1].xy, q) - e[1].z, dot(e[2].xy, q) - e[2].z, dot(e[3].xy, q) - e[3].z);
  let u = select(vec3f(e[2].xy, a.z), vec3f(e[0].xy, a.x), a.x > a.z);
  let v = select(vec3f(e[3].xy, a.w), vec3f(e[1].xy, a.y), a.y > a.w);
  let round = e[0].w; let corner = max(vec2f(u.z, v.z) + round, vec2f(0.)); let out = length(corner);
  let way = select(select(v.xy, u.xy, u.z > v.z), normalize(u.xy * corner.x + v.xy * corner.y + 1e-6), min(corner.x, corner.y) > 0.);
  return vec3f(way, out + min(max(u.z, v.z) + round, 0.) - round);
}
fn open_wheel(p: vec3f) -> bool {
  if (abs(p.x) < .5) { return false; }
  return distance(p.zy, sheet(1u).xy) < sheet(1u).z || distance(p.zy, sheet(2u).xy) < sheet(2u).z;
}
fn in_window(side: u32, p: vec3f) -> f32 {
  let q = on_side(side, p); var d = 9.;
  let many = shapes();
  for (var i = 0u; i < many; i++) {
    let e = edges_of(i);
    if (u32(e[1].w) == side && u32(e[2].w) <= HATCH) { d = min(d, reach(e, q).z); }
  }
  return d;
}

// Windows and wheel openings are holes, for the sun too.
fn cut(own: vec3f, uv: vec2f, finish: u32) -> bool {
  return finish == PAINT && (open_wheel(own) || in_window(side_of(uv), own) < 0.);
}

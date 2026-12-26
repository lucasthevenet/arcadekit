// Where a surface lies among all those that bake.ts has painted.
struct Look { color: vec4f, relief: vec4f } // color a: height. relief rg: slope * .5 + .5, b: roughness, a: openness

fn split_in(x: f32, by: f32) -> vec2f { let low = floor(x / by); return vec2f(x - low * by, low); }
fn unpacked(c: vec3f) -> Look {
  let a = split_in(c.x, 256.); let b = split_in(a.y, 256.); let d = split_in(c.y, 256.); let e = split_in(d.y, 256.);
  let s = split_in(c.z, 4096.); let root = vec3f(a.x, b.x, b.y) / 255.;
  return Look(vec4f(root * root, d.x / 255.), vec4f(s / 4095., e / 255.));
}
fn shelf(layer: i32) -> vec3f { return vec3f(f32(layer) * 4., 0., 0.); }
// As it is, without a filter that follows the slope.
fn plain(layer: i32, uv: vec2f) -> Look { return unpacked(paints.surface(shelf(layer), uv)); }

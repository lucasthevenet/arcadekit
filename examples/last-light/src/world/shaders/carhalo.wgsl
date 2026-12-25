// The bloom that damp evening air makes around a lamp. It faces the camera and fades as the lamp turns away.
struct Lamp { at: vec4f, way: vec4f, color: vec4f } // at.w: size in metres
@group(1) @binding(0) var<storage, read> lamps: array<Lamp>;
struct Glow { @builtin(position) at: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) color: vec3f }

@vertex fn vs(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> Glow {
  let lamp = lamps[index]; let uv = vec2f(f32(corner & 1u), f32(corner >> 1u)) * 2. - 1.;
  let ray = frame.eye.xyz - lamp.at.xyz; let far = length(ray); let eye = ray / max(far, .001);
  let facing = clamp(dot(lamp.way.xyz, eye), 0., 1.);
  // Far away a lamp is smaller than a pixel, but the eye still sees it shine.
  let size = max(lamp.at.w, far * frame.right.w * 7.);
  let p = lamp.at.xyz + eye * min(.5, far * .4) + (normalize(frame.right.xyz) * uv.x + normalize(frame.up.xyz) * uv.y) * size;
  // Near by the lens itself is bright enough. Further off the halo has to stand for it.
  let strength = pow(facing, 3.) * mix(.08, 1., ramp(3., 40., far));
  let keep = exp(-far * frame.horizon.w * 2.);
  return Glow(frame.clip * vec4f(p, 1.), uv, lamp.color.rgb * strength * keep);
}
@fragment fn fs(in: Glow) -> Pixel {
  let r = length(in.uv); let edge = max(1. - r, 0.);
  let core = exp(-r * r * 26.) * 1.6; let veil = pow(edge, 3.) * .5;
  return Pixel(vec4f(in.color * (core + veil), 0.), vec4f(0.));
}

struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) along: vec3f,
  @location(2) across: f32,
  @location(3) cover: f32,
  @location(4) flat: vec4f
}
const SEGMENTS = 24.;

@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) start: vec4f, @location(1) end: vec4f) -> Point {
  let t = f32(i / 2u) / SEGMENTS; let edge = f32(i & 1u) * 2. - 1.;
  let span = end.xyz - start.xyz; let hang = end.w * 4. * t * (1. - t);
  // The whole span swings a little, as heavy things do.
  let swing = sin(frame.eye.w * 1.4 + start.x) * .05 * (.5 + frame.wind.w) * hang;
  let p = start.xyz + span * t + vec3f(frame.wind.x * swing, -hang, frame.wind.y * swing);
  let along = normalize(span + vec3f(0., -end.w * 4. * (1. - 2. * t), 0.));
  let ray = frame.eye.xyz - p; let away = length(ray);
  let side = normalize(cross(along, ray));
  // Never thinner than a pixel and a bit. What is drawn too wide lets more light through.
  let half = max(start.w, .7 * frame.right.w * away);
  let w = vec4f(p + side * edge * half, 1.);
  return Point(frame.clip * w, w.xyz, along, edge, start.w / half, frame.steady * w);
}
@fragment fn fs(in: Point) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p);
  let side = normalize(cross(in.along, eye));
  let n = normalize(eye * sqrt(max(1. - in.across * in.across, .04)) + side * in.across);
  var s = surface(vec3f(.045), n, .5);
  let lit = pixel(light(s, 1., eye), in.p, in.flat, in.flat, 1.);
  // A single hair of shade is hard to see at dusk, so it keeps a little more than its share.
  let cover = pow(in.cover, .7) * (1. - ramp(.45, 1., abs(in.across)) * (1. - in.cover * in.cover));
  return Pixel(vec4f(lit.color.rgb * cover, cover), vec4f(0.));
}

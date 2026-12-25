struct Point { @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) road: vec2f, @location(3) now: vec4f, @location(4) was: vec4f }
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) road: vec2f) -> Point {
  let w = vec4f(p, 1.);
  return Point(frame.clip * w, p, n, road, frame.steady * w, frame.before * w);
}
@vertex fn shade(@location(0) p: vec3f) -> @builtin(position) vec4f { return frame.clip * vec4f(p, 1.); }
@fragment fn fs(in: Point) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p); let u = in.road.y; let edge = abs(u) - 3.7;
  let tar = textureSample(materials, tiled, in.p.xz / 2., ASPHALT); let dirt = textureSample(materials, tiled, in.p.xz / 2.5, THATCH);
  let on = 1. - ramp(-.06, .06, edge);
  var albedo = mix(dirt.rgb * dirt.rgb, tar.rgb * tar.rgb, on);
  let line = max(1. - ramp(.05, .07, abs(abs(u) - .1)), 1. - ramp(.05, .07, abs(abs(u) - 3.45)));
  albedo = mix(albedo, select(vec3f(.6), vec3f(.62, .42, .07), abs(u) < 1.), line * on * .85);
  var s = surface(albedo, normalize(in.n), mix(.95, .6, on));
  s.open = contact(in.p, s.normal);
  return pixel(light(s, sunshine(in.p, s.normal, in.at.xy), eye), in.p, in.now, in.was, 1.);
}

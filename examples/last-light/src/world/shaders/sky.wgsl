// The background, and the two bakes that turn it into light for everything else.
struct Corner { @builtin(position) at: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let ndc = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2. - 1.;
  return Corner(vec4f(ndc, 0., 1.), ndc); // depth 0 is infinitely far away
}

@fragment fn fs(in: Corner) -> Pixel {
  let ray = frame.forward.xyz + in.ndc.x * frame.right.xyz + in.ndc.y * frame.up.xyz;
  let way = normalize(ray);
  var color = clouds(way, heaven(vec3f(way.x, max(way.y, 0.), way.z)));
  // The disc is half a degree wide. Its edge is a little darker than its middle.
  let off = acos(clamp(dot(way, frame.sun.xyz), -1., 1.));
  color += frame.sun_light.rgb * 900. * (1. - ramp(.0044, .0054, off)) * (1. - .35 * ramp(0., .0046, off));
  let far = frame.eye.xyz + way * 1e5;
  return Pixel(vec4f(color, 1.), vec4f(moved(frame.steady * vec4f(far, 1.), frame.before * vec4f(far, 1.)), 1., 0.));
}

@fragment fn bake(in: Corner) -> @location(0) vec4f {
  let way = sky_way(in.ndc * vec2f(.5, -.5) + .5);
  let sky = clouds(vec3f(way.x, abs(way.y), way.z), heaven(vec3f(way.x, max(way.y, 0.), way.z)));
  // Below the horizon lies sunlit ground, brighter where one looks away from the sun.
  let facing = .75 - .35 * dot(normalize(way.xz + vec2f(1e-5, 0.)), normalize(frame.sun.xz));
  return vec4f(mix(sky, frame.ground.rgb * facing, ramp(.01, -.06, way.y)), 1.);
}

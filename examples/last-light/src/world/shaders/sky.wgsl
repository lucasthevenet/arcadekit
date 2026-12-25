// The background, and the map of it that lights everything else.
@group(1) @binding(0) var cloud_map: texture_2d<f32>; // light, a: how much of the sky behind comes through
@group(1) @binding(1) var endless: sampler;

struct Corner { @builtin(position) at: vec4f, @location(0) ndc: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let ndc = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2. - 1.;
  return Corner(vec4f(ndc, 0., 1.), ndc); // depth 0 is infinitely far away
}

// The whole sky turns by a hair in a ride. That is all one sees of its wind from down here.
fn clouds(way: vec3f) -> vec4f {
  let height = sqrt(asin(clamp(way.y, 0., 1.)) / (.5 * PI));
  let turn = atan2(way.x, -way.z) / (2. * PI) + .5 + frame.eye.w * frame.wind.z * 1.5e-5;
  let half = .5 / f32(textureDimensions(cloud_map).y);
  return textureSampleLevel(cloud_map, endless, vec2f(turn, clamp(1. - height, half, 1. - half)), 0.);
}

@fragment fn fs(in: Corner) -> Pixel {
  let ray = frame.forward.xyz + in.ndc.x * frame.right.xyz + in.ndc.y * frame.up.xyz;
  let way = normalize(ray); let cloud = clouds(way);
  // The disc is half a degree wide. Its edge is a little darker than its middle.
  let off = acos(clamp(dot(way, frame.sun.xyz), -1., 1.));
  let disc = frame.sun_light.rgb * 900. * (1. - ramp(.0044, .0054, off)) * (1. - .35 * ramp(0., .0046, off));
  let color = (heaven(vec3f(way.x, max(way.y, 0.), way.z)) + disc) * cloud.a + cloud.rgb;
  let far = frame.eye.xyz + way * 1e5;
  return Pixel(vec4f(color, 1.), vec4f(moved(frame.steady * vec4f(far, 1.), frame.before * vec4f(far, 1.)), 1., 0.));
}

@fragment fn bake(in: Corner) -> @location(0) vec4f {
  let way = sky_way(in.ndc * vec2f(.5, -.5) + .5); let cloud = clouds(vec3f(way.x, abs(way.y), way.z));
  let sky = heaven(vec3f(way.x, max(way.y, 0.), way.z)) * cloud.a + cloud.rgb;
  // Below the horizon lies sunlit ground, brighter where one looks away from the sun.
  let facing = .75 - .35 * dot(normalize(way.xz + vec2f(1e-5, 0.)), normalize(frame.sun.xz));
  // Trees and walls stand in front of the lower sky. What lies between them gets less of its light.
  let hidden = frame.zenith.w * ramp(1., .55, way.y);
  return vec4f(mix(mix(sky, frame.ground.rgb * .3, hidden), frame.ground.rgb * facing, ramp(.01, -.06, way.y)), 1.);
}

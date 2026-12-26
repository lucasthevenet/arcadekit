// All that lies around the road, as the light on every surface sees it. Follows heaven.wgsl.
@group(1) @binding(0) var cloud_map: texture_2d<f32>; // light, a: how much of the sky behind comes through
@group(1) @binding(1) var endless: sampler;

struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}
fn clouds(way: vec3f) -> vec4f {
  let height = sqrt(asin(clamp(way.y, 0., 1.)) / (.5 * PI)); let turn = atan2(way.x, -way.z) / (2. * PI) + .5;
  let half = .5 / f32(textureDimensions(cloud_map).y);
  return textureSampleLevel(cloud_map, endless, vec2f(turn, clamp(1. - height, half, 1. - half)), 0.);
}

@fragment fn bake(in: Corner) -> @location(0) vec4f {
  let way = sky_way(in.uv); let cloud = clouds(vec3f(way.x, abs(way.y), way.z));
  let sky = heaven(vec3f(way.x, max(way.y, 0.), way.z)) * cloud.a + cloud.rgb;
  // Below the horizon lies sunlit ground, brighter where one looks away from the sun.
  let facing = .75 - .35 * dot(normalize(way.xz + vec2f(1e-5, 0.)), normalize(frame.sun.xz));
  // Trees and walls stand in front of the lower sky. What lies between them gets less of its light.
  let hidden = frame.zenith.w * ramp(1., .55, way.y);
  return vec4f(mix(mix(sky, frame.ground.rgb * .3, hidden), frame.ground.rgb * facing, ramp(.01, -.06, way.y)), 1.);
}

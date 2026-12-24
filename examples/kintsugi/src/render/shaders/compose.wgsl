// The settled picture, before sparks and smoke are drawn on it.
@group(0) @binding(0) var settled: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f { return vec4f(textureSampleLevel(settled, linear, uv, 0.0).rgb, 1.0); }

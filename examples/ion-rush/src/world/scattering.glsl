// Sample the sky along a line towards the sun. Ridges and passing gates
// occlude those samples, cutting shafts through the sunlit dust.
float sunlight(vec2 uv) {
  if (any(greaterThan(abs(sun - 0.5), vec2(0.52)))) return 0.0;
  vec2 offset = (uv - sun) * vec2(lens[1][1] / lens[0][0], 1.0);
  float radius = length(offset);
  if (radius > 0.48) return 0.0;
  float openSky = 0.0;
  float jitter = fract(dot(gl_FragCoord.xy, vec2(0.75488, 0.56984)));
  for (int i = 0; i < 12; i++) {
    float t = (float(i) + jitter) / 12.0;
    float depth = texture2D(depthMap, mix(sun, uv, t * t)).r;
    // The sky cylinder has a radius of 1000 metres.
    float distanceZ = lens[3][2] / (2.0 * depth - 1.0 + lens[2][2]);
    openSky += smoothstep(500.0, 800.0, distanceZ);
  }
  float glow = 0.70 / (1.0 + 213.0 * radius * radius);
  float streak = 0.51 * exp(-130.0 * abs(offset.y) - 7.0 * abs(offset.x));
  float edge = max(abs(sun.x - 0.5), abs(sun.y - 0.5));
  return (glow + streak) * (openSky / 12.0) * (1.0 - smoothstep(0.4, 0.52, edge));
}

vec4 shade(vec2 uv) {
  vec2 d = 1.0 / resolution;
  vec3 sum = texture2D(highlights, uv).rgb;
  for (int i = 0; i < 4; i++) {
    vec2 offset = d * (0.6 + float(i) * 1.5);
    sum += texture2D(highlights, uv + offset).rgb;
    sum += texture2D(highlights, uv - offset).rgb;
    sum += texture2D(highlights, uv + vec2(offset.x, -offset.y)).rgb;
    sum += texture2D(highlights, uv + vec2(-offset.x, offset.y)).rgb;
  }
  return vec4(sum / 17.0, sunlight(uv));
}

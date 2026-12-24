// Invert the perspective projection for a positive distance along -Z.
float distanceAt(vec2 uv) {
  float depth = texture2D(depthMap, uv).r;
  return lens[3][2] / (2.0 * depth - 1.0 + lens[2][2]);
}

vec2 projectPoint(vec3 p, vec2 focal) {
  return 0.5 - 0.5 * focal * p.xy / p.z;
}

vec4 shade(vec2 uv) {
  vec2 focal = vec2(lens[0][0], lens[1][1]);
  vec3 origin = vec3((uv * 2.0 - 1.0) / focal, -1.0) * distanceAt(uv);
  // Reconstruct the banked road normal before any lanes in the quad branch.
  vec3 normal = normalize(cross(dFdx(origin), dFdy(origin)));
  if (texture2D(picture, uv).a > 0.75 || -origin.z > 90.0) return vec4(0.0);

  vec3 ray = reflect(normalize(origin), normal);
  // Stagger the first sample to avoid skipping thin beams in lockstep.
  float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
  float stride = 0.155;
  float travel = 0.06 + stride * jitter;
  float previous = travel;
  for (int i = 0; i < 32; ++i) {
    if (i >= 16 && quality < 0.7) break;
    travel += stride;
    vec3 p = origin + travel * ray;
    vec2 sampleUV = projectPoint(p, focal);
    if (p.z > -0.1 || any(greaterThan(abs(sampleUV - 0.5), vec2(0.5)))) break;
    float gap = -p.z - distanceAt(sampleUV);
    if (gap > 0.02 && gap < stride + 2.5) {
      // Bisect the crossing to resolve small lights even with long steps.
      for (int j = 0; j < 4; ++j) {
        float mid = 0.5 * (previous + travel);
        vec3 q = origin + mid * ray;
        if (-q.z > distanceAt(projectPoint(q, focal))) travel = mid;
        else previous = mid;
      }
      sampleUV = projectPoint(origin + travel * ray, focal);
      vec4 hit = texture2D(picture, sampleUV);
      float edge = max(abs(sampleUV.x - 0.5), abs(sampleUV.y - 0.5));
      float weight = (1.0 - smoothstep(0.40, 0.5, edge)) * (1.0 - smoothstep(18.0, 55.0, travel));
      if (hit.a < 0.75) break;
      return vec4(min(hit.rgb, vec3(1.0)), 1.0) * weight;
    }
    previous = travel;
    stride *= quality < 0.7 ? 1.3 : 1.16;
  }
  // The deck's environment reflection remains visible wherever a ray misses.
  return vec4(0.0);
}

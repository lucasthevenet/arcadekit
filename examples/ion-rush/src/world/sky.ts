import * as T from "three"
import { cloudLayer } from "./clouds.ts"
import { panoramaCenter, panoramaWidth, sunDirection } from "./lighting.ts"

export function sky(webgpu: boolean) {
  const clouds = cloudLayer(webgpu, Math.atan2(sunDirection.x, -sunDirection.z))
  const map = new T.TextureLoader().load("./sky.webp")
  map.colorSpace = T.SRGBColorSpace

  // Cover the steepest bank at full boost with the wider portrait lens.
  const geometry = new T.CylinderGeometry(1000, 1000, 3200, 128, 1, true)
  // The painting covers the start straight. Wrap the unoccupied canyon
  // portion around the back of the cylinder so the sun and moon occur once.
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    uniforms: { panorama: { value: map }, clouds: { value: clouds.map } },
    vertexShader: /* glsl */ `
      varying vec2 skyUV;
      void main() {
        skyUV = vec2(${panoramaCenter} + ${panoramaWidth} * (uv.x - 0.5), (uv.y - 0.5) * (3.2 * 2.55 / 2.1) + 0.17);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 skyUV;
      uniform sampler2D panorama;
      uniform sampler2D clouds;
      // Project thin, concentric bands of ice around the planet in sky.webp.
      // The far arc disappears behind the limb and the near arc fades in dust.
      vec3 rings(vec3 sky, vec2 uv) {
        vec2 p = vec2((uv.x - 0.412) * 3.0, uv.y - 0.59);
        vec2 orbit = mat2(0.968, 0.25, -0.25, 0.968) * p;
        float r = length(orbit * vec2(1.0, 6.2));
        float width = max(0.003, fwidth(r));
        float band = smoothstep(0.49, 0.54, r) * (1.0 - smoothstep(0.715, 0.725, r));
        band *= 0.62 + 0.26 * sin(r * 195.0) + 0.12 * sin(r * 71.0);
        band *= smoothstep(0.002, width + 0.006, abs(r - 0.67));
        band += 0.64 * (1.0 - smoothstep(0.002, width + 0.004, abs(r - 0.75)));
        float limb = orbit.y < 0.0 ? 1.0 : smoothstep(0.402, 0.414, length(p));
        return mix(sky, vec3(1.0, 0.78, 0.54), 0.42 * band * limb * smoothstep(0.28, 0.55, uv.y));
      }
      void main() {
        const float width = ${panoramaWidth};
        float u = mod(skyUV.x + 0.1, width) - 0.1;
        float t = (mod(skyUV.x - 0.5, width) - 0.5) / (width - 1.0);
        float canyon = 0.56 + 0.44 * abs(fract(2.0 * t) * 2.0 - 1.0);
        float horizon = 0.14 * smoothstep(0.0, 0.22, min(t, 1.0 - t));
        // Frame the planet above the spires without bending the horizon.
        vec2 skyPoint = vec2(u, skyUV.y);
        vec2 delta = skyPoint - vec2(0.397, 0.439);
        vec2 planetUV = vec2(0.412, 0.59) + delta * 1.46;
        float planet = 1.0 - smoothstep(0.10, 0.24, abs(delta.x));
        vec2 sampleUV = mix(skyPoint, planetUV, planet * smoothstep(0.295, 0.39, skyUV.y));
        vec3 front = texture2D(panorama, sampleUV).rgb;
        front = mix(front, vec3(0.002, 0.185, 0.32), smoothstep(0.993, 1.05, sampleUV.y));
        vec3 rear = texture2D(panorama, vec2(canyon, skyUV.y + horizon)).rgb;
        float fade = smoothstep(-0.075, 0.045, u) * (1.0 - smoothstep(0.97, 1.0, u));
        vec2 direction = vec2((${panoramaCenter} - skyUV.x) / width, (skyUV.y - 0.17) * (2.1 / 2.55));
        vec4 cloud = texture2D(clouds, direction) * (1.0 - smoothstep(0.78, 1.0, direction.y));
        vec3 sky = mix(rear, rings(front, planetUV), fade);
        gl_FragColor = vec4(sky * (1.0 - cloud.a) + 2.0 * cloud.rgb, 1.0);
      }`
  })
  function dispose() {
    geometry.dispose()
    material.dispose()
    clouds.dispose()
    map.dispose()
  }
  return { geometry, material, dispose }
}

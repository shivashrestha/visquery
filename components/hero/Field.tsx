'use client';

// The home-page hero: one photo, drawn as a live halftone in three.js.
//
// Every cell of a 96 x 64 grid (built by scripts/build_assets.py) becomes four dots, one per
// process ink. On paper (light theme) the cyan, magenta, yellow and key (black) dots multiply
// over the page, exactly like a printed CMYK halftone; on screen (dark theme) red, green, blue
// and white dots add up as light. Dot area is proportional to ink, so the photo appears out of
// the dots.
//
// The three verbs move the same dots:
//   read     the flat photo, with a loupe that follows the pointer
//   create   dots scattered into Gaussian noise and pulled back with a cosine diffusion schedule
//   explore  dots re-arranged by colour in OKLab space (height = lightness), drag to turn

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Verb } from '@/lib/verbs';
import { fieldFromImage, type FieldData } from '@/lib/fieldFromImage';

async function loadField(src: string): Promise<FieldData> {
  // A visitor's own photo (an object URL) is converted here; samples come prebuilt.
  if (src.startsWith('blob:') || /\.(jpe?g|png|webp)$/i.test(src)) return fieldFromImage(src);
  const buf = await (await fetch(src)).arrayBuffer();
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== 'VQF1') throw new Error('Not a VisQuery field file');
  const w = view.getUint16(4, true);
  const h = view.getUint16(6, true);
  const n = w * h;
  return {
    w,
    h,
    rgb: new Uint8Array(buf, 8, n * 3),
    lab: new Int8Array(buf, 8 + n * 3, n * 3),
    edge: new Uint8Array(buf, 8 + n * 6, n),
  };
}

// Process inks (light theme) and light primaries (dark theme), one per channel.
const INKS = [new THREE.Color('#00a0dc'), new THREE.Color('#e6007e'), new THREE.Color('#ffdd00'), new THREE.Color('#16171d')];
const LIGHTS = [new THREE.Color(1, 0.16, 0.2), new THREE.Color(0.1, 1, 0.3), new THREE.Color(0.2, 0.35, 1), new THREE.Color(0.85, 0.85, 0.85)];
// Halftone screen angles, as on a press: one direction per ink so the dots form rosettes.
const ANGLES = [15, 75, 0, 45].map((d) => (d * Math.PI) / 180);

const IMG_HALF_H = 1; // the photo spans 3 x 2 world units
const FOV = 32;

const vertex = /* glsl */ `
  attribute vec3 aImg;
  attribute vec3 aLab;
  attribute vec3 aColor;
  attribute float aSeed;

  uniform float uImg;
  uniform float uNoise;
  uniform float uLab;
  uniform float uMis;
  uniform vec2 uScreen;
  uniform int uChannel;
  uniform float uDark;
  uniform float uCellPx;
  uniform float uCamDist;
  uniform vec2 uMouse;
  uniform float uLens;

  varying float vAlpha;
  varying float vSize;

  float hash(float n) { return fract(sin(n) * 43758.5453123); }
  vec3 gauss3(float s) {
    float u1 = max(hash(s * 1.37 + 0.11), 1e-4);
    float u2 = hash(s * 2.71 + 0.53);
    float u3 = max(hash(s * 3.17 + 0.97), 1e-4);
    float u4 = hash(s * 5.03 + 0.29);
    float r1 = sqrt(-2.0 * log(u1));
    float r2 = sqrt(-2.0 * log(u3));
    return vec3(r1 * cos(6.2831853 * u2), r1 * sin(6.2831853 * u2), r2 * cos(6.2831853 * u4));
  }

  void main() {
    float ink;
    if (uChannel == 3) {
      // Key: black carries the shadows on paper, white light carries the highlights on screen.
      float lum = dot(aColor, vec3(0.2126, 0.7152, 0.0722));
      ink = uDark > 0.5 ? 0.7 * pow(max(0.0, (lum - 0.55) / 0.45), 1.3) : 0.6 * pow(max(0.0, (0.33 - lum) / 0.33), 1.6);
      ink *= 1.0 - uLab; // in colour space the dots overlap in depth; black would only add mud
    } else {
      float value = uChannel == 0 ? aColor.r : uChannel == 1 ? aColor.g : aColor.b;
      ink = uDark > 0.5 ? value * 0.9 : (1.0 - value) * 0.75;
    }

    // Each channel gets its own noise draw, so the inks fall out of register in the noise.
    vec3 noise = gauss3(aSeed + float(uChannel) * 1013.0) * vec3(1.15, 0.8, 0.9);
    vec3 offset = vec3(uScreen * (0.12 + 4.0 * uMis), 0.0);
    vec3 pos = (aImg + offset) * uImg + noise * uNoise + aLab * uLab;

    // Loupe: a fisheye around the pointer, only on the flat photo.
    float grow = 1.0;
    if (uLens > 0.0) {
      vec2 d = pos.xy - uMouse;
      float r = length(d);
      float R = 0.42;
      if (r < R && r > 0.0) {
        // r' = R * t * (1.7 - 0.7 t): 1.7x at the centre, easing back to 1x at the rim,
        // and the dots grow with the local magnification so the tone stays the same.
        float t = r / R;
        float k = mix(1.0, 1.7 - 0.7 * t, uLens);
        pos.xy = uMouse + d * k;
        grow = mix(1.0, 1.7 - 1.05 * t, uLens);
      }
    }

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Dot area is proportional to ink: radius = cell * sqrt(ink / pi).
    float cover = uDark > 0.5 ? 1.05 : 0.95;
    float diameter = 2.0 * uCellPx * sqrt(ink * cover / 3.14159) * grow * (uCamDist / -mv.z) * (1.0 - 0.4 * uLab);
    vSize = diameter;
    vAlpha = diameter < 0.6 ? 0.0 : 1.0;
    gl_PointSize = diameter + 1.0;
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uInk;
  uniform float uDark;
  varying float vAlpha;
  varying float vSize;

  void main() {
    if (vAlpha <= 0.0) discard;
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float edge = 1.0 - smoothstep(1.0 - 2.0 / (vSize + 1.0), 1.0, d);
    if (edge <= 0.0) discard;
    // Paper: multiply (white leaves the page untouched). Screen: add light.
    gl_FragColor = uDark > 0.5 ? vec4(uInk * edge, 1.0) : vec4(mix(vec3(1.0), uInk, edge), 1.0);
  }
`;

interface Props {
  src: string;
  verb: Verb;
  dark: boolean;
  reducedMotion: boolean;
  /** Called once the field is on screen (or failed). */
  onReady?: (ok: boolean) => void;
}

export default function Field({ src, verb, dark, reducedMotion, onReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ verb, dark, reducedMotion });
  live.current = { verb, dark, reducedMotion };
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    const el = host.current!;
    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
    } catch {
      onReadyRef.current?.(false);
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
    const group = new THREE.Group();
    scene.add(group);

    const materials = [0, 1, 2, 3].map(
      (c) =>
        new THREE.ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: fragment,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          uniforms: {
            uImg: { value: 0 },
            uNoise: { value: 1 },
            uLab: { value: 0 },
            uMis: { value: 1 },
            uScreen: { value: new THREE.Vector2() },
            uChannel: { value: c },
            uDark: { value: 0 },
            uCellPx: { value: 4 },
            uCamDist: { value: 5 },
            uMouse: { value: new THREE.Vector2(99, 99) },
            uLens: { value: 0 },
            uInk: { value: INKS[c].clone() },
          },
        }),
    );

    const applyTheme = () => {
      const isDark = live.current.dark;
      const bg = getComputedStyle(el).getPropertyValue('--bg').trim() || (isDark ? '#0f172a' : '#f8f5f1');
      renderer.setClearColor(new THREE.Color(bg), 1);
      materials.forEach((m, c) => {
        m.uniforms.uDark.value = isDark ? 1 : 0;
        (m.uniforms.uInk.value as THREE.Color).copy(isDark ? LIGHTS[c] : INKS[c]);
        if (isDark) {
          m.blending = THREE.AdditiveBlending;
        } else {
          m.blending = THREE.CustomBlending;
          m.blendEquation = THREE.AddEquation;
          m.blendSrc = THREE.DstColorFactor;
          m.blendDst = THREE.ZeroFactor;
        }
        m.needsUpdate = true;
      });
    };
    applyTheme();

    let cellWorld = (2 * IMG_HALF_H) / 64;
    let camDist = 5;
    const resize = () => {
      const w = el.clientWidth;
      const h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const t = Math.tan(((FOV / 2) * Math.PI) / 180);
      camDist = Math.max(IMG_HALF_H / t, (1.5 * IMG_HALF_H) / (camera.aspect * t)) * 1.06;
      camera.position.set(0, 0, camDist);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      const pxPerWorld = h / (2 * t * camDist);
      materials.forEach((m, c) => {
        m.uniforms.uCellPx.value = cellWorld * pxPerWorld * renderer.getPixelRatio();
        m.uniforms.uCamDist.value = camDist;
        (m.uniforms.uScreen.value as THREE.Vector2).set(Math.cos(ANGLES[c]), Math.sin(ANGLES[c])).multiplyScalar(cellWorld);
      });
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Pointer: loupe position on the photo plane, and drag-to-turn in explore.
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hit = new THREE.Vector3();
    const mouse = new THREE.Vector2(99, 99);
    let pointerIn = false;
    let drag: { x: number; yaw: number } | null = null;
    let yaw = 0;
    let yawTarget = 0;
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      if (ray.ray.intersectPlane(plane, hit)) mouse.set(hit.x, hit.y);
      pointerIn = e.pointerType === 'mouse' || drag !== null;
      if (drag) yawTarget = drag.yaw + ((e.clientX - drag.x) / r.width) * Math.PI * 1.5;
    };
    const onDown = (e: PointerEvent) => {
      if (live.current.verb !== 'explore') return;
      drag = { x: e.clientX, yaw: yawTarget };
      el.setPointerCapture(e.pointerId);
    };
    const onUp = () => (drag = null);
    const onLeave = () => (pointerIn = false);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerleave', onLeave);

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => setTimeout(applyTheme, 0);
    media.addEventListener('change', onScheme);

    let raf = 0;
    let points: THREE.Points[] = [];
    let geometry: THREE.BufferGeometry | null = null;

    loadField(src)
      .then((f) => {
        if (disposed) return;
        const n = f.w * f.h;
        cellWorld = (2 * IMG_HALF_H) / f.h;
        const img = new Float32Array(n * 3);
        const lab = new Float32Array(n * 3);
        const col = new Float32Array(n * 3);
        const seed = new Float32Array(n);
        // Centre the colour cloud and scale it by this photo's own spread, so a muted photo
        // fills the frame as well as a vivid one (a and b share one scale, so hue angles hold).
        const Ls = new Float32Array(n);
        const As = new Float32Array(n);
        const Bs = new Float32Array(n);
        let mL = 0, mA = 0, mB = 0;
        // The file stores OKLab in 8 bits; a half-step dither undoes the visible banding.
        const dither = (i: number, k: number) => (((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) + 1) % 1 - 0.5;
        for (let i = 0; i < n; i++) {
          Ls[i] = (f.lab[i * 3] + 127 + dither(i, 1)) / 254;
          As[i] = (f.lab[i * 3 + 1] + dither(i, 2)) / 317;
          Bs[i] = (f.lab[i * 3 + 2] + dither(i, 3)) / 317;
          mL += Ls[i]; mA += As[i]; mB += Bs[i];
        }
        mL /= n; mA /= n; mB /= n;
        let vL = 0, vAB = 0;
        for (let i = 0; i < n; i++) {
          vL += (Ls[i] - mL) ** 2;
          vAB += ((As[i] - mA) ** 2 + (Bs[i] - mB) ** 2) / 2;
        }
        const sL = Math.sqrt(vL / n) || 1;
        const sAB = Math.sqrt(vAB / n) || 1;
        for (let i = 0; i < n; i++) {
          const x = i % f.w;
          const y = Math.floor(i / f.w);
          img[i * 3] = (x + 0.5 - f.w / 2) * cellWorld;
          img[i * 3 + 1] = (f.h / 2 - y - 0.5) * cellWorld;
          lab[i * 3] = ((As[i] - mA) / sAB) * 0.5;
          lab[i * 3 + 1] = ((Ls[i] - mL) / sL) * 0.42;
          lab[i * 3 + 2] = ((Bs[i] - mB) / sAB) * 0.5;
          col[i * 3] = f.rgb[i * 3] / 255;
          col[i * 3 + 1] = f.rgb[i * 3 + 1] / 255;
          col[i * 3 + 2] = f.rgb[i * 3 + 2] / 255;
          seed[i] = i * 0.618 + 1;
        }
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(img, 3));
        geometry.setAttribute('aImg', new THREE.BufferAttribute(img, 3));
        geometry.setAttribute('aLab', new THREE.BufferAttribute(lab, 3));
        geometry.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
        geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
        points = materials.map((m) => {
          const p = new THREE.Points(geometry!, m);
          p.frustumCulled = false;
          group.add(p);
          return p;
        });
        resize();
        start();
        onReadyRef.current?.(true);
      })
      .catch(() => onReadyRef.current?.(false));

    // ---- motion ----
    // Diffusion clock for "create": s runs 1 (pure noise) to 0 (the photo).
    const alphaBar = (s: number) => Math.cos(((s + 0.008) / 1.008) * (Math.PI / 2)) ** 2;
    const w = { img: 0, noise: 1, lab: 0, lens: 0, mis: 1 };
    let s = 1;
    let phase: 'denoise' | 'hold' | 'noise' = 'denoise';
    let phaseT = 0;
    let lastVerb: Verb | null = null;
    let intro = true;

    function start() {
      let last = performance.now();
      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const { verb: v, reducedMotion: still } = live.current;

        if (v !== lastVerb) {
          if (v === 'create' && lastVerb !== null) {
            phase = 'noise';
            phaseT = 0;
          }
          lastVerb = v;
        }

        // Target weights for the current verb.
        let tImg = 1;
        let tNoise = 0;
        let tLab = 0;
        if (v === 'create' || intro) {
          if (still) {
            s = intro ? 0 : 0.55;
            intro = false;
          } else {
            phaseT += dt;
            if (phase === 'noise') {
              s = Math.min(1, phaseT / 0.9);
              if (phaseT >= 0.9) [phase, phaseT] = ['denoise', 0];
            } else if (phase === 'denoise') {
              s = Math.max(0, 1 - phaseT / (intro ? 2.6 : 3.2));
              if (s <= 0) {
                [phase, phaseT] = ['hold', 0];
                intro = false;
              }
            } else if (phaseT > 1.8) {
              [phase, phaseT] = ['noise', 0];
            }
          }
          const ab = alphaBar(s);
          tImg = Math.sqrt(ab);
          tNoise = Math.sqrt(1 - ab);
        } else if (v === 'explore') {
          tImg = 0;
          tLab = 1;
        }

        const k = still ? 1 : 1 - Math.exp(-dt * (v === 'create' ? 14 : 4.5));
        w.img += (tImg - w.img) * k;
        w.noise += (tNoise - w.noise) * k;
        w.lab += (tLab - w.lab) * k;
        const lensOn = v === 'read' && pointerIn && !intro ? 1 : 0;
        w.lens += (lensOn - w.lens) * (still ? 1 : 1 - Math.exp(-dt * 8));
        w.mis = Math.min(1, w.noise * 1.4 + w.lab * 0.6);

        // Explore turns slowly on its own; other verbs come back square to the viewer.
        if (v === 'explore') {
          if (!drag && !still) yawTarget += dt * 0.25;
        } else {
          yawTarget = Math.round(yawTarget / (Math.PI * 2)) * Math.PI * 2;
        }
        yaw += (yawTarget - yaw) * (still ? 1 : 1 - Math.exp(-dt * 5));
        group.rotation.set(0.42 * w.lab, yaw, 0);

        for (const m of materials) {
          m.uniforms.uImg.value = w.img;
          m.uniforms.uNoise.value = w.noise;
          m.uniforms.uLab.value = w.lab;
          m.uniforms.uMis.value = w.mis;
          m.uniforms.uLens.value = w.lens;
          (m.uniforms.uMouse.value as THREE.Vector2).copy(mouse);
        }
        renderer.render(scene, camera);
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }

    // Pause when the hero is off screen.
    const io = new IntersectionObserver(([entry]) => {
      if (!points.length) return;
      if (entry.isIntersecting && !raf) start();
      else if (!entry.isIntersecting && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    io.observe(el);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      media.removeEventListener('change', onScheme);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerleave', onLeave);
      geometry?.dispose();
      materials.forEach((m) => m.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [src]);

  return <div ref={host} className="hero-field" data-verb={verb} />;
}

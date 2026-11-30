'use client';

// Gaussian splats with Spark (World Labs) inside a three.js scene.

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';

export interface SplatInfo {
  count: number;
  bytes: number;
  loadMs: number;
  /** One splat's parameters, to show what a Gaussian is made of. */
  example: { center: number[]; scales: number[]; quaternion: number[]; opacity: number; color: number[] } | null;
  /** Share of splats whose longest axis is over 10x their shortest: needles and discs. */
  anisotropic: number;
  medianScale: number;
}

export interface FrameStats {
  frames: number;
  medianMs: number;
  p95Ms: number;
  /** Share of frames slower than one 60 Hz refresh (16.7 ms). */
  slow: number;
}

export interface SplatViewerHandle {
  load(source: { url: string } | { bytes: ArrayBuffer; name: string }, bytes: number): Promise<SplatInfo>;
  measure(ms: number): Promise<FrameStats>;
}

interface Props {
  mode: 'splats' | 'centers';
  maxSh: number;
  autoRotate: boolean;
  /** Receives the viewer's imperative API once the scene exists (a prop, since next/dynamic does not forward refs). */
  onHandle: (h: SplatViewerHandle | null) => void;
}

export default function SplatViewer({ mode, maxSh, autoRotate, onHandle }: Props) {
  const view = useRef({ mode, maxSh });
  view.current = { mode, maxSh };
  const onHandleRef = useRef(onHandle);
  onHandleRef.current = onHandle;
  const host = useRef<HTMLDivElement>(null);
  const state = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    group: THREE.Group;
    mesh: SplatMesh | null;
    points: THREE.Points | null;
    frameTimes: number[] | null;
  } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
    camera.position.set(0, 0, 3);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotateSpeed = 1.2;
    scene.add(new SparkRenderer({ renderer }));
    // Most captures are stored y-down; flip them upright once, for splats and points alike.
    const group = new THREE.Group();
    group.quaternion.set(1, 0, 0, 0);
    scene.add(group);
    state.current = { renderer, scene, camera, controls, group, mesh: null, points: null, frameTimes: null };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let last = performance.now();
    renderer.setAnimationLoop(() => {
      const now = performance.now();
      state.current?.frameTimes?.push(now - last);
      last = now;
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.dispose();
      const s = state.current;
      s?.mesh?.dispose();
      s?.points?.geometry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      state.current = null;
    };
  }, []);

  useEffect(() => {
    const s = state.current;
    if (!s) return;
    s.controls.autoRotate = autoRotate;
    if (s.mesh) {
      s.mesh.visible = mode === 'splats';
      s.mesh.maxSh = maxSh;
    }
    if (s.points) s.points.visible = mode === 'centers';
  }, [mode, maxSh, autoRotate]);

  useEffect(() => {
    const handle: SplatViewerHandle = {
      async load(source, bytes) {
        const s = state.current;
        if (!s) throw new Error('Viewer not ready');
        const t0 = performance.now();
        if (s.mesh) {
          s.group.remove(s.mesh);
          s.mesh.dispose();
        }
        if (s.points) {
          s.group.remove(s.points);
          s.points.geometry.dispose();
          (s.points.material as THREE.Material).dispose();
        }
        const mesh = new SplatMesh(
          'url' in source ? { url: source.url } : { fileBytes: source.bytes, fileName: source.name },
        );
        s.group.add(mesh);
        s.mesh = mesh;
        await mesh.initialized;
        const loadMs = performance.now() - t0;

        // Read every splat once: bounds for framing, centres for the point view, a few statistics.
        const count = mesh.packedSplats?.numSplats ?? 0;
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const box = new THREE.Box3();
        const scalesMax: number[] = [];
        let aniso = 0;
        let example: SplatInfo['example'] = null;
        const pick = Math.floor(count / 2);
        mesh.forEachSplat((i, center, scales, quaternion, opacity, color) => {
          positions.set([center.x, center.y, center.z], i * 3);
          colors.set([color.r, color.g, color.b], i * 3);
          box.expandByPoint(center);
          const hi = Math.max(scales.x, scales.y, scales.z);
          const lo = Math.max(1e-6, Math.min(scales.x, scales.y, scales.z));
          if (i % 7 === 0) scalesMax.push(hi);
          if (hi / lo > 10) aniso++;
          if (i === pick)
            example = {
              center: center.toArray(),
              scales: scales.toArray(),
              quaternion: quaternion.toArray(),
              opacity,
              color: [color.r, color.g, color.b],
            };
        });
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const points = new THREE.Points(
          geom,
          new THREE.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: true }),
        );
        s.group.add(points);
        s.points = points;
        mesh.visible = view.current.mode === 'splats';
        mesh.maxSh = view.current.maxSh;
        points.visible = view.current.mode === 'centers';

        // Frame the capture: robust bounds (ignore far-flung floaters) via the central 90% of points.
        const centre = new THREE.Vector3();
        box.getCenter(centre);
        const size = box.getSize(new THREE.Vector3()).length();
        const radius = Math.min(size / 2, robustRadius(positions, centre));
        const world = centre.clone().applyQuaternion(s.group.quaternion);
        s.controls.target.copy(world);
        s.camera.position.copy(world).add(new THREE.Vector3(0, radius * 0.3, radius * 3));
        s.camera.near = radius / 200;
        s.camera.far = radius * 200;
        s.camera.updateProjectionMatrix();
        s.controls.update();

        scalesMax.sort((a, b) => a - b);
        return {
          count,
          bytes,
          loadMs,
          example,
          anisotropic: count ? aniso / count : 0,
          medianScale: scalesMax[Math.floor(scalesMax.length / 2)] ?? 0,
        };
      },

      async measure(ms) {
        const s = state.current;
        if (!s) throw new Error('Viewer not ready');
        s.frameTimes = [];
        await new Promise((r) => setTimeout(r, ms));
        const times = s.frameTimes.slice(3).sort((a, b) => a - b);
        s.frameTimes = null;
        return {
          frames: times.length,
          medianMs: times[Math.floor(times.length / 2)] ?? 0,
          p95Ms: times[Math.floor(times.length * 0.95)] ?? 0,
          slow: times.length ? times.filter((t) => t > 17.5).length / times.length : 0,
        };
      },
    };
    onHandleRef.current(handle);
    return () => onHandleRef.current(null);
  }, []);

  return <div ref={host} className="relief" aria-label="Gaussian splat viewer. Drag to orbit, scroll to zoom." />;
}

function robustRadius(positions: Float32Array, centre: THREE.Vector3): number {
  const n = positions.length / 3;
  const step = Math.max(1, Math.floor(n / 4000));
  const d: number[] = [];
  for (let i = 0; i < n; i += step) {
    d.push(Math.hypot(positions[i * 3] - centre.x, positions[i * 3 + 1] - centre.y, positions[i * 3 + 2] - centre.z));
  }
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length * 0.9)] || 1;
}

'use client';

// A photo pushed into 3D by its depth map, rendered with three.js (WebGL).

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sampleDepth } from './sampleDepth';

export interface ReliefProps {
  photoUrl: string;
  /** Normalised depth, 1 = nearest, row-major at depthW x depthH. */
  depth: Float32Array;
  depthW: number;
  depthH: number;
  /** Photo width / height. */
  aspect: number;
  /** Displacement of the nearest point, as a fraction of the photo height. */
  strength: number;
  mode: 'mesh' | 'points';
  /** Drop triangles that span a depth jump instead of stretching them. */
  cutEdges: boolean;
  autoRotate: boolean;
}

/** Grid resolution of the mesh: at most this many vertices across. */
const MAX_COLS = 256;
/** A triangle whose corners differ by more than this (normalised depth) is torn. */
const TEAR = 0.05;

export default function Relief(props: ReliefProps) {
  const host = useRef<HTMLDivElement>(null);
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    object: THREE.Object3D | null;
    texture: THREE.Texture | null;
  } | null>(null);

  // Scene, camera, controls and render loop: created once.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 50);
    camera.position.set(0.55, 0.25, 2.1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 0, 0.1);
    controls.minDistance = 0.6;
    controls.maxDistance = 5;
    three.current = { renderer, scene, camera, controls, object: null, texture: null };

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

    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      const t = three.current;
      if (t?.object) disposeObject(t.object);
      t?.texture?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, []);

  useEffect(() => {
    if (three.current) three.current.controls.autoRotate = props.autoRotate;
  }, [props.autoRotate]);

  // Geometry: rebuilt whenever the photo, depth or settings change.
  const { photoUrl, depth, depthW, depthH, aspect, strength, mode, cutEdges } = props;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    let cancelled = false;

    const cols = Math.min(MAX_COLS, depthW);
    const rows = Math.max(2, Math.round(cols / aspect));
    const n = cols * rows;
    const pos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const d = new Float32Array(n);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        const u = i / (cols - 1);
        const v = j / (rows - 1);
        d[k] = sampleDepth(depth, depthW, depthH, u, v);
        pos[k * 3] = (u - 0.5) * aspect;
        pos[k * 3 + 1] = 0.5 - v;
        pos[k * 3 + 2] = d[k] * strength;
        uv[k * 2] = u;
        uv[k * 2 + 1] = 1 - v;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));

    const build = (texture: THREE.Texture, image: HTMLImageElement) => {
      if (cancelled) return;
      let object: THREE.Object3D;
      if (mode === 'mesh') {
        const index: number[] = [];
        const tri = (a: number, b: number, c: number) => {
          if (cutEdges && Math.max(d[a], d[b], d[c]) - Math.min(d[a], d[b], d[c]) > TEAR) return;
          index.push(a, b, c);
        };
        for (let j = 0; j < rows - 1; j++) {
          for (let i = 0; i < cols - 1; i++) {
            const a = j * cols + i;
            tri(a, a + cols, a + 1);
            tri(a + 1, a + cols, a + cols + 1);
          }
        }
        geometry.setIndex(index);
        object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
      } else {
        // Points take their colour from the photo at their grid cell.
        const c = document.createElement('canvas');
        c.width = cols;
        c.height = rows;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0, cols, rows);
        const px = ctx.getImageData(0, 0, cols, rows).data;
        const colors = new Float32Array(n * 3);
        for (let k = 0; k < n; k++) {
          colors[k * 3] = px[k * 4] / 255;
          colors[k * 3 + 1] = px[k * 4 + 1] / 255;
          colors[k * 3 + 2] = px[k * 4 + 2] / 255;
        }
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        object = new THREE.Points(
          geometry,
          new THREE.PointsMaterial({ size: 2.2 / cols, vertexColors: true, sizeAttenuation: true }),
        );
      }
      if (t.object) {
        t.scene.remove(t.object);
        disposeObject(t.object);
      }
      t.scene.add(object);
      t.object = object;
    };

    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      t.texture?.dispose();
      t.texture = texture;
      build(texture, image);
    };
    image.src = photoUrl;

    return () => {
      cancelled = true;
    };
  }, [photoUrl, depth, depthW, depthH, aspect, strength, mode, cutEdges]);

  return <div ref={host} className="relief" aria-label="3D relief of the photo. Drag to orbit, scroll to zoom." />;
}

function disposeObject(o: THREE.Object3D) {
  const m = o as THREE.Mesh;
  m.geometry?.dispose();
  const mat = m.material as THREE.Material | THREE.Material[] | undefined;
  if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
  else mat?.dispose();
}

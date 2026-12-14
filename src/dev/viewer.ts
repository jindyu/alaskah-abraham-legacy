import {
  CapsuleGeometry, CylinderGeometry, Mesh, MeshLambertMaterial, PCFSoftShadowMap, PerspectiveCamera,
  Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Loop } from '../core/loop.ts';
import { noteError } from '../core/diagnostics.ts';
import { applyLighting, type StageLights } from '../world/stage/lighting.ts';
import { findMarker, type MarkerKind } from '../world/stage/markers.ts';
import { loadStage, type LoadedStage } from '../world/stage/stageLoader.ts';

/**
 * 개발 뷰어 (단계 0): 무대를 불러 카메라로 돌려 본다.
 * 주소 인자: ?stage=<id> &time=afternoon|dusk &freeze=1 (자동 회전·탐침 멈춤)
 */
export interface ViewerState {
  ready: boolean;
  error: string | null;
  stageId: string;
  time: string;
  fps: number;
  frames: number;
  triangles: number;
  drawCalls: number;
  terrainMs: number;
  loadMs: number;
  terrainTriangles: number;
  chunks: number;
  markers: string[];
  /** 탐침(지형 위를 도는 작은 기둥)의 발 높이와 지형 높이 차 — 0 이어야 한다 */
  probeGap: number;
}

const MARKER_COLORS: Record<MarkerKind, string> = {
  spawn: '#2f9e44', gate: '#7048e8', act: '#f08c00', cam: '#1c7ed6', path: '#868e96',
};

export function startViewer(container: HTMLElement): ViewerState {
  const q = new URLSearchParams(location.search);
  const stageId = q.get('stage') ?? 'test_dunes';
  const freeze = q.get('freeze') === '1';
  // &cam=near: 출발점 뒤 가까이 (사람 눈높이에 가까운 구도로 비교할 때)
  const camNear = q.get('cam') === 'near';
  const state: ViewerState = {
    ready: false, error: null, stageId, time: q.get('time') ?? '', fps: 0, frames: 0,
    triangles: 0, drawCalls: 0, terrainMs: 0, loadMs: 0, terrainTriangles: 0, chunks: 0, markers: [], probeGap: 0,
  };

  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.5, 1500);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.autoRotate = !freeze;
  controls.autoRotateSpeed = 0.35;
  controls.maxPolarAngle = Math.PI * 0.48;

  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:8px;top:8px;padding:6px 8px;font:12px/1.4 ui-monospace,monospace;'
    + 'color:#fff;background:rgba(0,0,0,.45);border-radius:6px;pointer-events:none;white-space:pre';
  container.appendChild(hud);

  const resize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  let stage: LoadedStage | null = null;
  let lights: StageLights | null = null;
  const probe = new Mesh(new CapsuleGeometry(0.35, 1.1, 4, 8), new MeshLambertMaterial({ color: '#c92a2a' }));
  probe.castShadow = true;
  const probeCenter = new Vector3();
  let probeAngle = 0;
  let fpsFrames = 0;
  let fpsTime = 0;
  let hudTime = 0;

  const loop = new Loop((dt) => {
    controls.update(dt);
    if (stage) {
      if (!freeze) probeAngle += dt * 0.25;
      const px = probeCenter.x + Math.cos(probeAngle) * 18;
      const pz = probeCenter.z + Math.sin(probeAngle) * 18;
      const ground = stage.grid.heightAt(px, pz);
      probe.position.set(px, ground + 0.9, pz);
      state.probeGap = probe.position.y - 0.9 - ground;
    }
    renderer.render(scene, camera);
    state.frames++;
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 1) {
      state.fps = Math.round(fpsFrames / fpsTime);
      fpsFrames = 0;
      fpsTime = 0;
    }
    state.triangles = renderer.info.render.triangles;
    state.drawCalls = renderer.info.render.calls;
    hudTime += dt;
    if (hudTime >= 0.5) {
      hudTime = 0;
      hud.textContent = `${state.stageId} · ${state.time}\nfps ${state.fps}  tris ${state.triangles}  calls ${state.drawCalls}\n`
        + `terrain ${state.terrainMs.toFixed(0)}ms (${state.terrainTriangles} tris, ${state.chunks} chunks)  load ${state.loadMs.toFixed(0)}ms`;
    }
  }, undefined, (n) => fail(new Error(`render loop stopped after ${n} consecutive failures`)));

  function fail(err: unknown) {
    noteError('viewer', err);
    state.error = err instanceof Error ? err.message : String(err);
    hud.textContent = `오류: ${state.error}`;
    hud.style.background = 'rgba(160,20,20,.85)';
  }

  loadStage(stageId)
    .then((s) => {
      stage = s;
      scene.add(s.root);
      lights = applyLighting(scene, s.manifest, state.time || s.manifest.sun.time);
      state.time = lights.time;
      Object.assign(state, {
        terrainMs: s.stats.terrainMs, loadMs: s.stats.loadMs,
        terrainTriangles: s.stats.terrainTriangles, chunks: s.stats.chunks,
        markers: s.markers.map((m) => m.name),
      });
      for (const m of s.markers) {
        const pin = new Mesh(new CylinderGeometry(0.25, 0.25, 2.4, 6), new MeshLambertMaterial({ color: MARKER_COLORS[m.kind] }));
        pin.position.copy(m.position).add(new Vector3(0, 1.2, 0));
        pin.name = `pin:${m.name}`;
        s.root.add(pin);
      }
      const spawn = findMarker(s.markers, 'spawn', 'player');
      if (spawn) probeCenter.copy(spawn.position);
      s.root.add(probe);
      placeCamera(s);
      state.ready = true;
    })
    .catch(fail);

  /** cam_overview 마커가 있으면 그 자리·방향, 없으면 무대를 비스듬히 내려다본다. */
  function placeCamera(s: LoadedStage) {
    const cam = findMarker(s.markers, 'cam', 'overview');
    const fwd = new Vector3();
    if (cam) {
      camera.position.copy(cam.position);
      camera.quaternion.copy(cam.quaternion);
      camera.getWorldDirection(fwd);
    } else {
      const r = Math.max(...s.manifest.terrain.size) * 0.55;
      camera.position.set(r * 0.6, r * 0.45, r * 0.6);
      fwd.set(-0.6, -0.45, -0.6).normalize();
    }
    const spawn = findMarker(s.markers, 'spawn', 'player');
    if (camNear && spawn) {
      // 사람 눈높이에 가까운 구도: 출발점 9m 뒤, 4.5m 위에서 앞쪽 12m 를 본다
      const h = new Vector3(fwd.x, 0, fwd.z).normalize();
      const look = spawn.position.clone().addScaledVector(h, 12);
      look.y = s.grid.heightAt(look.x, look.z);
      camera.position.copy(spawn.position).addScaledVector(h, -9);
      camera.position.y = s.grid.heightAt(camera.position.x, camera.position.z) + 4.5;
      camera.lookAt(look);
      controls.target.copy(look);
      controls.update();
      return;
    }
    // 시선이 지형에 닿는 곳을 회전 중심으로 (닿지 않으면 원점)
    const p = camera.position.clone();
    controls.target.set(0, s.grid.heightAt(0, 0), 0);
    for (let k = 0; k < 400; k++) {
      p.addScaledVector(fwd, 1.5);
      if (p.y <= s.grid.heightAt(p.x, p.z)) {
        controls.target.copy(p);
        break;
      }
    }
    controls.update();
  }

  loop.start();
  return state;
}

import * as THREE from 'three';
import { markSharedMaterial } from '../world/voxel';

/**
 * 발밑 접촉 그림자 (5차 P5-B): 인물·짐승 발밑에 깔리는 부드러운 타원 얼룩.
 * 실시간 그림자 맵은 해 방향으로 길게 늘어져 발이 땅에 닿은 자리가 비어 보이므로, 바로 아래에 짙은 얼룩을 하나 더 깐다.
 * 지오메트리·재질·텍스처는 모두가 공유한다 (메시 하나 = 드로우콜 하나, 재질·셰이더 추가 없음). 크기는 메시 scale 로만 바꾼다.
 * 메시는 주인(root)의 자식이라 따로 갱신할 것이 없다 → step() 에서 할 일·할당 없음.
 */
export const CONTACT_SHADOW = {
  /** 가운데 짙기 (가장자리로 갈수록 0) */
  opacity: 0.7,
  color: 0x140e0a,
  /** 땅에서 띄우는 높이 (z-fighting 방지, polygonOffset 과 함께) */
  lift: 0.012,
};

const CONTACT_NAME = 'contact-shadow';
let geo: THREE.PlaneGeometry | null = null;
let mat: THREE.MeshBasicMaterial | null = null;

/** 가운데가 짙고 가장자리로 부드럽게 사라지는 알파 텍스처 (DataTexture 라 노드 테스트에서도 만들어진다) */
function blobTexture(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n * 2 - 1, y = (j + 0.5) / n * 2 - 1;
      const r = Math.min(1, Math.hypot(x, y));
      // 안쪽 35% 는 거의 꽉 차고, 바깥으로 smoothstep 으로 사라진다
      const t = Math.max(0, Math.min(1, (r - 0.4) / 0.6));
      const a = 1 - t * t * (3 - 2 * t);
      const o = (j * n + i) * 4;
      data[o] = 255; data[o + 1] = 255; data[o + 2] = 255; data[o + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** 공유 재질 (한 번 만들어 무대 해제에도 dispose 하지 않는다) */
export function contactShadowMaterial(): THREE.MeshBasicMaterial {
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color: CONTACT_SHADOW.color, map: blobTexture(), transparent: true, opacity: CONTACT_SHADOW.opacity,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    mat.name = CONTACT_NAME;
    markSharedMaterial(mat);
  }
  return mat;
}

function contactShadowGeometry(): THREE.PlaneGeometry {
  if (!geo) {
    geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2); // 바닥에 눕힘 → 메시 회전 없이 scale.x/z 가 곧 반지름
    geo.userData.shared = true;
  }
  return geo;
}

/**
 * 발밑 접촉 그림자 메시. rx·rz = 타원 반지름 (주인 로컬 단위, 주인의 scale 을 따라간다), y = 주인 로컬 땅 높이.
 * 그림자 맵에는 안 들어가고(castShadow=false) 정적 병합 대상도 아니다(투명 재질).
 */
export function contactShadow(rx: number, rz = rx, y = 0): THREE.Mesh {
  const m = new THREE.Mesh(contactShadowGeometry(), contactShadowMaterial());
  m.name = CONTACT_NAME;
  m.scale.set(rx, 1, rz);
  m.position.y = y + CONTACT_SHADOW.lift;
  m.renderOrder = 1;
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}

/** 공유 지오메트리인가 (주인을 dispose 할 때 건너뛴다) */
export function isContactShadow(o: THREE.Object3D): boolean {
  return o.name === CONTACT_NAME;
}

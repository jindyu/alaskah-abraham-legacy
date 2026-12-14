import * as THREE from 'three';
import { VoxelBuilder } from '../world/voxel';
import { PAL } from '../world/palette';
import { getCast, type CastMember } from './cast';
import { npcLook, type NpcLook } from './variation';
import { contactShadow, isContactShadow } from './contactShadow';

/** 인물 부위 빌더: 관절 피벗이 원점이라 정점 AO 의 '원점 아래 = 땅' 은 끈다 (부위끼리의 접합부 AO 는 그대로). 말풍선 같은 표식은 AO 자체를 끈다 */
function vb(seed: number, ao = true): VoxelBuilder {
  const b = new VoxelBuilder(seed, false);
  b.aoGround = false;
  if (!ao) b.vertexAo = false;
  return b;
}

/** 화면에서 인물이 작다는 감사 지적 반영: 모든 인물 공통 확대 (픽셀 격자는 그대로, 모델 단위만 키움) */
export const ACTOR_PRESENCE = 1.12;

export type ActorPose =
  | 'stand'
  | 'walk'
  | 'kneel'
  | 'fallen'
  | 'pray'
  | 'carry_wood'
  | 'swing_axe'
  | 'offer'
  | 'bound'
  | 'cower'
  | 'command'
  | 'sit_throne'
  | 'stir_pot'
  | 'faint_hunger'
  | 'point_accuse';

export type EmoteType = '!' | '?' | '...' | 'heart' | 'anger' | 'sweat' | 'panic' | 'resolve';

export class Actor {
  readonly id: string;
  readonly cast: CastMember;
  readonly look: NpcLook;
  readonly root = new THREE.Group();

  private head = new THREE.Group();
  private body = new THREE.Group();
  private leftArm = new THREE.Group();
  private rightArm = new THREE.Group();
  private leftLeg = new THREE.Group();
  private rightLeg = new THREE.Group();
  private propContainer = new THREE.Group();
  private bubbleContainer = new THREE.Group();
  private wingsLeft?: THREE.Group;
  private wingsRight?: THREE.Group;
  private halo?: THREE.Group;
  private ropeMesh?: THREE.Group;
  private contact?: THREE.Mesh;

  private pose: ActorPose = 'stand';
  private walkTime = 0;
  private currentProp: string | null = null;
  private emote: { type: EmoteType; life: number } | null = null;
  private spinState: { speed: number; elapsed: number; duration: number } | null = null;
  private swingTimer = 0;

  facing = 0; // 라디안 (0 = 남쪽/앞)

  constructor(id: string, castId?: string) {
    this.id = id;
    this.cast = getCast(castId || id);
    this.look = npcLook(id, this.cast);
    this.buildMesh();
  }

  private buildMesh(): void {
    const k = this.look;
    // 색·머리 모양은 look(결정적 변주) 우선. 아래 코드는 c 를 look 값으로 덮어 쓴 사본으로 읽는다
    const c = { ...this.cast, skinColor: k.skinColor, tunicColor: k.tunicColor, accentColor: k.accentColor, hairColor: k.hairColor, beardColor: k.beardColor, headpiece: k.headpiece, defaultProp: k.prop };
    const s = k.scale * ACTOR_PRESENCE;
    this.root.scale.set(s, s, s);

    // ── 다리 ──
    const legBuilderL = vb(11);
    legBuilderL.box(0, -0.3, 0, 0.2, 0.6, 0.22, c.skinColor, { tex: 'soil' });
    this.leftLeg.add(legBuilderL.build());
    this.leftLeg.position.set(-0.14, 0.6, 0);

    const legBuilderR = vb(11);
    legBuilderR.box(0, -0.3, 0, 0.2, 0.6, 0.22, c.skinColor, { tex: 'soil' });
    this.rightLeg.add(legBuilderR.build());
    this.rightLeg.position.set(0.14, 0.6, 0);

    // ── 몸통 (튜닉 + 허리띠) ──
    const bodyBuilder = vb(11);
    // 튜닉
    bodyBuilder.box(0, 0.35, 0, 0.52, 0.7, 0.32, c.tunicColor, { tex: 'fabricCream' });
    // 허리띠
    bodyBuilder.box(0, 0.25, 0, 0.54, 0.12, 0.34, c.accentColor, { tex: 'stripeSaffron' });
    // 긴 겉옷 밑단 (다리 위를 덮음)
    if (k.robe) {
      bodyBuilder.box(0, -0.42, 0, 0.6, 0.5, 0.38, c.tunicColor, { tex: 'fabricCream' });
      bodyBuilder.box(0, -0.42, 0, 0.62, 0.07, 0.4, c.accentColor, { tex: 'stripeSaffron' });
    }
    // 무늬
    if (k.pattern === 1) bodyBuilder.box(0, 0.0, 0, 0.56, 0.07, 0.35, c.accentColor, { tex: 'stripeSaffron' });
    else if (k.pattern === 2) bodyBuilder.box(0, 0.5, 0.165, 0.1, 0.5, 0.02, c.accentColor);
    else if (k.pattern === 3) bodyBuilder.box(0, 0.62, 0, 0.56, 0.08, 0.34, c.accentColor, { tex: 'stripeSaffron' });
    // 비스듬한 띠
    if (k.sash) {
      bodyBuilder.box(-0.1, 0.45, 0.17, 0.12, 0.32, 0.02, c.accentColor);
      bodyBuilder.box(0.06, 0.28, 0.17, 0.12, 0.2, 0.02, c.accentColor);
    }
    // 어깨 망토 (왕·제사장)
    if (c.id === 'nimrod' || c.id === 'melchizedek' || c.id === 'abimelech' || c.id === 'pharaoh') {
      bodyBuilder.box(0, 0.4, -0.2, 0.6, 0.72, 0.08, c.id === 'melchizedek' ? 0x3a5699 : c.id === 'nimrod' ? 0x8a1c1c : c.accentColor, { tex: 'fabricCream' });
      bodyBuilder.box(0, 0.68, 0, 0.66, 0.1, 0.38, c.id === 'nimrod' ? 0x8a1c1c : c.accentColor, { tex: 'stripeSaffron' });
    }
    // 가죽 갑옷 (근위병·가신)
    if (c.id === 'guard' || c.id === 'soldier') {
      bodyBuilder.box(0, 0.45, 0, 0.56, 0.4, 0.36, 0x6e6e76, { tex: 'metal' });
    }
    // 화살통 (이스마엘)
    if (c.id === 'ishmael' || c.id === 'ishmael_young') {
      bodyBuilder.box(0.12, 0.5, -0.24, 0.14, 0.55, 0.12, 0x5a3a22);
      bodyBuilder.box(0.12, 1.02, -0.24, 0.08, 0.12, 0.08, 0xdddddd);
    }
    this.body.add(bodyBuilder.build());
    this.body.position.set(0, 0.6, 0);

    // ── 팔 ──
    const armBuilderL = vb(11);
    armBuilderL.box(0, -0.25, 0, 0.15, 0.55, 0.18, c.tunicColor, { tex: 'fabricCream' });
    armBuilderL.box(0, -0.5, 0, 0.13, 0.15, 0.15, c.skinColor);
    this.leftArm.add(armBuilderL.build());
    this.leftArm.position.set(-0.35, 0.6, 0);

    const armBuilderR = vb(11);
    armBuilderR.box(0, -0.25, 0, 0.15, 0.55, 0.18, c.tunicColor, { tex: 'fabricCream' });
    armBuilderR.box(0, -0.5, 0, 0.13, 0.15, 0.15, c.skinColor);
    this.rightArm.add(armBuilderR.build());
    this.rightArm.position.set(0.35, 0.6, 0);

    // 손 소품 슬롯
    this.propContainer.position.set(0, -0.45, 0.1);
    this.rightArm.add(this.propContainer);

    // ── 머리 (얼굴 + 머리카락 + 수염 + 두건) ──
    const headBuilder = vb(11);
    // 얼굴
    headBuilder.box(0, 0.22, 0, 0.38, 0.38, 0.38, c.skinColor);
    // 눈 (검은 픽셀)
    headBuilder.box(-0.09, 0.23, 0.2, 0.05, 0.05, 0.02, 0x111111);
    headBuilder.box(0.09, 0.23, 0.2, 0.05, 0.05, 0.02, 0x111111);
    // 머리카락
    headBuilder.box(0, 0.36, -0.04, 0.42, 0.18, 0.42, c.hairColor);
    if (k.hairStyle === 1) headBuilder.box(0, 0.4, -0.02, 0.48, 0.2, 0.48, c.hairColor);
    else if (k.hairStyle === 2) headBuilder.box(0, 0.0, -0.17, 0.4, 0.5, 0.1, c.hairColor);

    // 수염
    if (c.beardColor) {
      const long = c.id === 'abraham' || c.id === 'melchizedek' || c.id === 'noah' || c.id === 'terah';
      headBuilder.box(0, long ? 0.0 : 0.08, 0.12, 0.36, long ? 0.33 : 0.22, 0.22, c.beardColor);
      // 긴 수염은 턱 쪽 눈(0.23)을 덮어 얼굴이 흰 상자로만 읽혔다 — 수염 위, 두건 아래 살빛 띠에 눈을 한 번 더 (수염 앞면 0.23 보다 앞)
      if (long) {
        headBuilder.box(-0.09, 0.35, 0.2, 0.06, 0.05, 0.05, 0x111111);
        headBuilder.box(0.09, 0.35, 0.2, 0.06, 0.05, 0.05, 0x111111);
      }
    }

    // 모자/장식
    if (c.headpiece === 'crown') {
      headBuilder.box(0, 0.46, 0, 0.44, 0.12, 0.44, 0xf5c022);
      // 왕관 뾰족 장식 + 보석
      headBuilder.box(-0.15, 0.58, 0, 0.07, 0.12, 0.07, 0xf5c022);
      headBuilder.box(0, 0.6, 0, 0.07, 0.16, 0.07, 0xf5c022);
      headBuilder.box(0.15, 0.58, 0, 0.07, 0.12, 0.07, 0xf5c022);
      headBuilder.box(0, 0.5, 0.23, 0.07, 0.07, 0.02, c.id === 'melchizedek' ? 0x3a5699 : 0xd32f2f);
    } else if (c.headpiece === 'helmet') {
      headBuilder.box(0, 0.44, 0, 0.46, 0.2, 0.46, 0x8a8a92, { tex: 'metal' });
      headBuilder.box(0, 0.58, 0, 0.1, 0.14, 0.3, c.accentColor); // 투구 볏
      headBuilder.box(0, 0.3, 0.22, 0.06, 0.18, 0.03, 0x8a8a92); // 코 가리개
    } else if (c.headpiece === 'turban') {
      headBuilder.box(0, 0.44, 0, 0.46, 0.18, 0.46, c.accentColor, { tex: 'fabricCream' });
      headBuilder.box(0.2, 0.28, -0.06, 0.1, 0.34, 0.2, c.accentColor, { tex: 'fabricCream' }); // 늘어진 끝자락
    } else if (c.headpiece === 'veil') {
      headBuilder.box(0, 0.38, -0.08, 0.46, 0.5, 0.42, c.accentColor, { tex: 'fabricCream' });
      headBuilder.box(0, -0.12, -0.15, 0.5, 0.5, 0.14, c.accentColor, { tex: 'fabricCream' }); // 어깨까지 내려온 베일
    } else if (c.headpiece === 'band') {
      headBuilder.box(0, 0.38, 0, 0.42, 0.06, 0.42, c.accentColor);
    }

    this.head.add(headBuilder.build());
    this.head.position.set(0, 1.25, 0);

    // 머리 위 말풍선 컨테이너
    this.bubbleContainer.position.set(0, 1.85, 0);

    // ── 천사 전용: 날개와 황금 후광 (Angel Wings & Golden Halo) ──
    if (c.id === 'angel' || this.id.includes('angel')) {
      const wingMat = { tex: 'fabricCream' as const };
      // 좌측 날개
      const leftWingGroup = new THREE.Group();
      const lb = vb(11);
      lb.box(-0.15, 0.25, -0.15, 0.12, 0.45, 0.12, 0xffffff, wingMat);
      lb.box(-0.32, 0.50, -0.22, 0.10, 0.65, 0.30, 0xffffff, wingMat);
      lb.box(-0.48, 0.72, -0.26, 0.08, 0.75, 0.26, 0xffffff, wingMat);
      lb.box(-0.42, 0.82, -0.24, 0.06, 0.22, 0.14, 0xffdf78); // 황금 깃털 테두리
      leftWingGroup.add(lb.build());
      leftWingGroup.position.set(-0.18, 0.45, -0.18);
      leftWingGroup.rotation.y = -0.6;
      leftWingGroup.rotation.z = -0.18;
      leftWingGroup.scale.set(1.4, 1.3, 1.4);
      this.wingsLeft = leftWingGroup;
      this.body.add(leftWingGroup);

      // 우측 날개
      const rightWingGroup = new THREE.Group();
      const rb = vb(11);
      rb.box(0.15, 0.25, -0.15, 0.12, 0.45, 0.12, 0xffffff, wingMat);
      rb.box(0.32, 0.50, -0.22, 0.10, 0.65, 0.30, 0xffffff, wingMat);
      rb.box(0.48, 0.72, -0.26, 0.08, 0.75, 0.26, 0xffffff, wingMat);
      rb.box(0.42, 0.82, -0.24, 0.06, 0.22, 0.14, 0xffdf78); // 황금 깃털 테두리
      rightWingGroup.add(rb.build());
      rightWingGroup.position.set(0.18, 0.45, -0.18);
      rightWingGroup.rotation.y = 0.6;
      rightWingGroup.rotation.z = 0.18;
      rightWingGroup.scale.set(1.4, 1.3, 1.4);
      this.wingsRight = rightWingGroup;
      this.body.add(rightWingGroup);

      // 황금 후광 (Halo)
      const haloGroup = new THREE.Group();
      const hb = vb(9);
      hb.box(0, 0.58, 0.2, 0.46, 0.07, 0.07, 0xffe98a);
      hb.box(0, 0.58, -0.2, 0.46, 0.07, 0.07, 0xffe98a);
      hb.box(-0.23, 0.58, 0, 0.07, 0.07, 0.46, 0xffe98a);
      hb.box(0.23, 0.58, 0, 0.07, 0.07, 0.46, 0xffe98a);
      haloGroup.add(hb.build());
      this.halo = haloGroup;
      this.head.add(haloGroup);
    }

    // 결박용 밧줄 메쉬 (기본 숨김)
    const ropeB = vb(11);
    ropeB.box(0, 0.35, 0, 0.56, 0.34, 0.36, 0x7c5535, { tex: 'soil' });
    this.ropeMesh = ropeB.build();
    this.ropeMesh.visible = false;
    this.body.add(this.ropeMesh);

    // 계층 조립
    this.body.add(this.head);
    this.body.add(this.leftArm);
    this.body.add(this.rightArm);
    this.body.add(this.bubbleContainer);

    this.root.add(this.leftLeg);
    this.root.add(this.rightLeg);
    this.root.add(this.body);
    // 발밑 접촉 그림자 (공유 지오메트리·재질, root 의 scale 을 따라감)
    this.contact = contactShadow(0.42, 0.34);
    this.root.add(this.contact);

    if (c.defaultProp) {
      this.attachProp(c.defaultProp);
    }
  }

  setPose(pose: ActorPose): void {
    this.pose = pose;
    this.resetJoints();
    // 쓰러진 자세는 root 가 눕혀져 그림자 판이 세워지므로 숨긴다
    if (this.contact) this.contact.visible = pose !== 'fallen';

    switch (pose) {
      case 'kneel':
        this.body.position.y = 0.35;
        this.leftLeg.rotation.x = Math.PI / 2.5;
        this.rightLeg.rotation.x = Math.PI / 2.5;
        this.leftLeg.position.y = 0.35;
        this.rightLeg.position.y = 0.35;
        this.leftArm.rotation.x = -Math.PI / 6;
        this.rightArm.rotation.x = -Math.PI / 6;
        break;

      case 'fallen':
        this.root.rotation.x = -Math.PI / 2;
        this.root.position.y = 0.2;
        break;

      case 'pray':
        this.body.position.y = 0.35;
        this.leftLeg.rotation.x = Math.PI / 2.5;
        this.rightLeg.rotation.x = Math.PI / 2.5;
        this.leftLeg.position.y = 0.35;
        this.rightLeg.position.y = 0.35;
        this.leftArm.rotation.x = -Math.PI / 2.5;
        this.rightArm.rotation.x = -Math.PI / 2.5;
        this.leftArm.rotation.z = Math.PI / 8;
        this.rightArm.rotation.z = -Math.PI / 8;
        break;

      case 'carry_wood':
        this.body.rotation.x = Math.PI / 8;
        this.leftArm.rotation.x = -Math.PI / 3;
        this.rightArm.rotation.x = -Math.PI / 3;
        break;

      case 'swing_axe':
        this.rightArm.rotation.x = -Math.PI * 0.85;
        this.rightArm.rotation.z = -Math.PI / 6;
        break;

      case 'offer':
        this.leftArm.rotation.x = -Math.PI / 2.5;
        this.rightArm.rotation.x = -Math.PI / 2.5;
        break;

      case 'bound':
        this.leftArm.rotation.x = Math.PI / 6;
        this.leftArm.rotation.y = Math.PI / 3;
        this.leftArm.position.z = -0.12;
        this.rightArm.rotation.x = Math.PI / 6;
        this.rightArm.rotation.y = -Math.PI / 3;
        this.rightArm.position.z = -0.12;
        if (this.ropeMesh) this.ropeMesh.visible = true;
        break;

      case 'cower':
        this.body.position.y = 0.45;
        this.body.rotation.x = -Math.PI / 10;
        this.leftLeg.rotation.x = Math.PI / 5;
        this.rightLeg.rotation.x = Math.PI / 5;
        this.leftArm.rotation.x = -Math.PI * 0.65;
        this.leftArm.rotation.z = Math.PI / 4;
        this.rightArm.rotation.x = -Math.PI * 0.65;
        this.rightArm.rotation.z = -Math.PI / 4;
        this.head.rotation.x = Math.PI / 8;
        break;

      case 'command':
        this.rightArm.rotation.x = -Math.PI * 0.48;
        this.rightArm.rotation.z = -Math.PI / 12;
        this.leftArm.rotation.x = Math.PI / 8;
        this.leftArm.rotation.z = Math.PI / 8;
        break;

      case 'sit_throne':
        this.body.position.y = 0.45;
        this.leftLeg.rotation.x = -Math.PI / 2;
        this.leftLeg.position.y = 0.45;
        this.leftLeg.position.z = 0.22;
        this.rightLeg.rotation.x = -Math.PI / 2;
        this.rightLeg.position.y = 0.45;
        this.rightLeg.position.z = 0.22;
        this.leftArm.rotation.x = -Math.PI / 3;
        this.rightArm.rotation.x = -Math.PI / 3;
        break;

      case 'stir_pot':
        this.body.position.y = 0.45;
        this.leftLeg.rotation.x = -Math.PI / 2.2;
        this.rightLeg.rotation.x = -Math.PI / 2.2;
        this.leftArm.rotation.x = -Math.PI / 4;
        this.rightArm.rotation.x = -Math.PI / 2.4;
        this.rightArm.rotation.z = Math.PI / 6;
        break;

      case 'faint_hunger':
        this.body.position.y = 0.35;
        this.body.rotation.x = Math.PI / 12;
        this.leftLeg.rotation.x = Math.PI / 3;
        this.rightLeg.rotation.x = Math.PI / 2.5;
        this.leftArm.rotation.x = -Math.PI / 6;
        this.rightArm.rotation.x = -Math.PI / 6;
        this.head.rotation.x = -Math.PI / 8; // 위를 쳐다봄
        break;

      case 'point_accuse':
        this.rightArm.rotation.x = -Math.PI * 0.55;
        this.rightArm.rotation.z = -Math.PI / 8;
        this.head.rotation.x = Math.PI / 12;
        break;

      case 'stand':
      case 'walk':
      default:
        break;
    }
  }

  private resetJoints(): void {
    if (this.ropeMesh) this.ropeMesh.visible = false;
    this.root.rotation.x = 0;
    this.root.rotation.z = 0;
    this.root.position.y = 0;
    this.body.position.y = 0.6;
    this.body.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.leftArm.rotation.set(0, 0, 0);
    this.rightArm.rotation.set(0, 0, 0);
    this.leftLeg.position.set(-0.14, 0.6, 0);
    this.rightLeg.position.set(0.14, 0.6, 0);
    this.leftLeg.rotation.set(0, 0, 0);
    this.rightLeg.rotation.set(0, 0, 0);
  }

  updateAnimation(dt: number, isMoving: boolean): void {
    if (this.emote) {
      this.emote.life -= dt;
      if (this.emote.life <= 0) {
        this.clearBubble();
      }
    }

    if (this.spinState) {
      this.spinState.elapsed += dt;
      this.root.rotation.y += this.spinState.speed * dt;
      if (this.spinState.elapsed >= this.spinState.duration) {
        this.spinState = null;
      }
    }

    if (this.swingTimer > 0) {
      this.swingTimer -= dt;
      const p = 1 - Math.max(0, this.swingTimer / 0.35);
      this.rightArm.rotation.x = -Math.PI * (0.85 - p * 0.95);
      if (this.swingTimer <= 0) {
        this.setPose('stand');
      }
    }

    if (this.wingsLeft && this.wingsRight) {
      const flap = Math.sin(this.walkTime * 2.8) * 0.16;
      this.wingsLeft.rotation.y = -0.6 + flap;
      this.wingsRight.rotation.y = 0.6 - flap;
    }
    if (this.halo) {
      this.halo.position.y = 0.05 + Math.sin(this.walkTime * 1.8) * 0.03;
    }
    if (this.pose === 'cower') {
      this.body.position.x = (Math.random() - 0.5) * 0.03;
      this.head.rotation.z = (Math.random() - 0.5) * 0.06;
    }

    if (this.pose === 'walk' || isMoving) {
      this.walkTime += dt * 10;
      const swing = Math.sin(this.walkTime) * 0.6;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      if (this.pose !== 'swing_axe' && this.pose !== 'carry_wood') {
        this.leftArm.rotation.x = -swing * 0.8;
        this.rightArm.rotation.x = swing * 0.8;
      }
      this.body.position.y = 0.6 + Math.abs(Math.sin(this.walkTime * 2)) * 0.04;
    } else if (this.pose === 'stand') {
      this.resetJoints();
      // 가벼운 호흡 바운스
      this.walkTime += dt * 2;
      this.body.position.y = 0.6 + Math.sin(this.walkTime) * 0.015;
    }
  }

  moveTo(targetX: number, targetZ: number, speed: number, dt: number): boolean {
    const p = this.root.position;
    const dx = targetX - p.x;
    const dz = targetZ - p.z;
    const dist = Math.hypot(dx, dz);

    if (dist < 0.08) {
      p.x = targetX;
      p.z = targetZ;
      return true; // 도달
    }

    const moveDist = Math.min(dist, speed * dt);
    p.x += (dx / dist) * moveDist;
    p.z += (dz / dist) * moveDist;

    this.facing = Math.atan2(dx, dz);
    this.root.rotation.y = this.facing;
    this.updateAnimation(dt, true);
    return false;
  }

  face(dirOrTarget: 'up' | 'down' | 'left' | 'right' | { x: number; z: number } | number): void {
    if (typeof dirOrTarget === 'number') {
      this.facing = dirOrTarget;
    } else if (typeof dirOrTarget === 'string') {
      switch (dirOrTarget) {
        case 'down': this.facing = 0; break;
        case 'up': this.facing = Math.PI; break;
        case 'left': this.facing = Math.PI / 2; break;
        case 'right': this.facing = -Math.PI / 2; break;
      }
    } else {
      const dx = dirOrTarget.x - this.root.position.x;
      const dz = dirOrTarget.z - this.root.position.z;
      this.facing = Math.atan2(dx, dz);
    }
    this.root.rotation.y = this.facing;
  }

  spin(turns = 1, secondsPerTurn = 0.22, clockwise = true): void {
    const dir = clockwise ? 1 : -1;
    const totalAngle = turns * Math.PI * 2 * dir;
    const duration = Math.max(0.05, turns * secondsPerTurn);
    this.spinState = { speed: totalAngle / duration, elapsed: 0, duration };
  }

  rotate(degrees: number): void {
    const rad = (degrees * Math.PI) / 180;
    this.root.rotation.z = rad;
    if (this.contact) this.contact.visible = this.pose !== 'fallen' && Math.abs(rad) < 0.35;
  }

  swingEquippedAction(face?: 'up' | 'down' | 'left' | 'right'): void {
    if (face) this.face(face);
    this.setPose('swing_axe');
    this.swingTimer = 0.35;
  }

  attachProp(propId: string): void {
    this.detachProp();
    this.currentProp = propId;

    const pb = vb(11);
    switch (propId) {
      case 'axe':
        // 도끼 자루
        pb.box(0, 0, 0, 0.06, 0.7, 0.06, 0x6e4a2e);
        // 도끼날
        pb.box(0, 0.28, 0.1, 0.08, 0.2, 0.22, 0x9e9ea6, { tex: 'stone' });
        break;

      case 'torch':
        // 횃불 막대
        pb.box(0, 0, 0, 0.07, 0.8, 0.07, 0x5a3d24);
        // 불꽃 헤드
        pb.box(0, 0.42, 0, 0.18, 0.22, 0.18, 0xf39c12);
        pb.box(0, 0.44, 0, 0.1, 0.15, 0.1, 0xffeb3b);
        break;

      case 'staff':
        pb.box(0, 0.1, 0, 0.07, 1.3, 0.07, 0x7c5335);
        pb.box(0.05, 0.78, 0, 0.14, 0.07, 0.07, 0x7c5335); // 굽은 손잡이
        break;

      case 'knife':
        pb.box(0, -0.05, 0, 0.05, 0.15, 0.05, 0x4a3220);
        pb.box(0, 0.12, 0, 0.04, 0.25, 0.08, 0xb0b8c0);
        break;

      case 'jar': // 어깨 높이의 항아리
        pb.box(0, 0.1, 0, 0.3, 0.34, 0.3, 0xba6a44, { tex: 'soil' });
        pb.box(0, 0.32, 0, 0.18, 0.1, 0.18, 0x8a4a2c);
        break;

      case 'pitcher': // 물동이
        pb.box(0, 0, 0, 0.28, 0.38, 0.28, 0xba6a44, { tex: 'soil' });
        break;

      case 'wood': // 번제 나무
        pb.box(0, 0.2, -0.15, 0.5, 0.25, 0.35, 0x7a5238);
        break;

      case 'jewelry': // 금 장신구 상자
        pb.box(0, 0, 0, 0.22, 0.16, 0.2, 0xf5c022);
        break;

      case 'scepter': // 니므롯 왕실 홀
        pb.box(0, 0, 0, 0.06, 0.85, 0.06, 0xd4af37);
        pb.box(0, 0.44, 0, 0.14, 0.14, 0.14, 0xb71c1c);
        pb.box(0, 0.52, 0, 0.22, 0.08, 0.08, 0xf5c022);
        break;

      case 'spear': // 바벨 왕실 근위병 장창
        pb.box(0, 0.2, 0, 0.05, 1.8, 0.05, 0x5a3d24);
        pb.box(0, 1.15, 0, 0.08, 0.32, 0.12, 0xc8963e, { tex: 'metal' });
        break;

      case 'ladle': // 팥죽 국자
        pb.box(0, 0, 0, 0.04, 0.6, 0.04, 0x7a5238);
        pb.box(0, 0.28, 0.06, 0.12, 0.08, 0.12, 0x5a3a22);
        break;

      case 'bow': // 사냥용 활
        pb.box(0, 0, 0, 0.06, 1.1, 0.06, 0x4a301e, { tex: 'wood' });
        pb.box(0, 0, -0.06, 0.02, 1.0, 0.02, 0xdddddd);
        break;

      default:
        pb.box(0, 0, 0, 0.1, 0.1, 0.1, 0xcccccc);
        break;
    }

    const mesh = pb.build();
    this.propContainer.add(mesh);
  }

  detachProp(): void {
    while (this.propContainer.children.length > 0) {
      const child = this.propContainer.children[0];
      this.propContainer.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
      }
    }
    this.currentProp = null;
  }

  showBubble(type: EmoteType, duration = 2.0): void {
    this.clearBubble();
    this.emote = { type, life: duration };

    const bb = vb(9, false);
    // 흰색 바탕 타일
    bb.box(0, 0, 0, 0.4, 0.4, 0.06, 0xffffff);

    // 기호 픽셀
    switch (type) {
      case '!':
        bb.box(0, 0.05, 0.04, 0.08, 0.18, 0.04, 0xd32f2f);
        bb.box(0, -0.1, 0.04, 0.08, 0.06, 0.04, 0xd32f2f);
        break;
      case '?':
        bb.box(0, 0.06, 0.04, 0.18, 0.16, 0.04, 0x1976d2);
        bb.box(0, -0.1, 0.04, 0.08, 0.06, 0.04, 0x1976d2);
        break;
      case 'heart':
        bb.box(0, 0, 0.04, 0.22, 0.22, 0.04, 0xe91e63);
        break;
      case 'anger':
        bb.box(0, 0, 0.04, 0.2, 0.2, 0.04, 0xb71c1c);
        break;
      case 'sweat':
        bb.box(0, 0, 0.04, 0.14, 0.22, 0.04, 0x00bcd4);
        break;
      case 'panic':
        bb.box(-0.08, 0.05, 0.04, 0.06, 0.2, 0.04, 0x9c27b0);
        bb.box(0.08, 0.05, 0.04, 0.06, 0.2, 0.04, 0x9c27b0);
        bb.box(0, -0.08, 0.04, 0.16, 0.06, 0.04, 0x9c27b0);
        break;
      case 'resolve':
        bb.box(0, 0, 0.04, 0.22, 0.22, 0.04, 0xfbc02d);
        bb.box(0, 0, 0.05, 0.12, 0.12, 0.04, 0xffeb3b);
        break;
      case '...':
      default:
        bb.box(-0.1, 0, 0.04, 0.06, 0.06, 0.04, 0x424242);
        bb.box(0, 0, 0.04, 0.06, 0.06, 0.04, 0x424242);
        bb.box(0.1, 0, 0.04, 0.06, 0.06, 0.04, 0x424242);
        break;
    }

    const bMesh = bb.build();
    this.bubbleContainer.add(bMesh);
  }

  clearBubble(): void {
    while (this.bubbleContainer.children.length > 0) {
      const child = this.bubbleContainer.children[0];
      this.bubbleContainer.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
      }
    }
    this.emote = null;
  }

  dispose(): void {
    this.detachProp();
    this.clearBubble();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !isContactShadow(obj)) {
        obj.geometry?.dispose();
      }
    });
  }
}

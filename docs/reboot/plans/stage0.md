# 단계 0 계획 — 깨끗한 바닥과 터레인 기초

> 상태: **계획 (승인 대기)** · 작성 2026-12-14
> 진행 방식(R11): 이 계획 승인 → 진행 → 결과 평가 → 그 평가를 반영해 단계 1 계획.

## 1. 목표

새 게임을 올릴 **빈 바닥**을 만들고, 그 위에 **Blender에서 만든 지형이 브라우저에 로우폴리로 뜨는 길**을 한 번 끝까지 뚫는다. 그래픽 품질을 판단하는 단계가 아니다. 단계 1(아트 테스트)에서 쓸 도구와 규칙이 제대로 돌아가는지 확인하는 단계다.

## 2. 하지 않는 것 (단계 0 범위 밖)

인물, 툰 셰이딩, 식생 흩뿌리기, UI, 대사·번역, 저장, 오디오, 이야기 시스템, 압축(meshopt·KTX2), 실제 무대 제작. 모두 그것이 처음 필요한 단계에서 새로 만든다(번역 → 단계 2, 저장 → 단계 3, 오디오 → 단계 2).

## 3. 결정 사항 (이 계획에서 정하는 것)

| # | 결정 | 이유 |
|---|---|---|
| D0-1 | **기존 코드는 가져오지 않는다.** 모든 코드를 새로 짜고, 옛 코드는 태그로 보존해 필요할 때 '점검 목록'으로만 읽는다 | 옛 저장·오디오·입력은 옛 구조(권·장, 픽셀 HUD, 미니게임)에 묶여 있고, 작은 모듈은 새로 짜는 게 더 빠름 (사용자 제안, R12) |
| D0-2 | 같은 저장소에서 `main`에 태그 `legacy-v1`을 달고, 새 브랜치 `reboot`에서 옛 `src/`·`tests/`·`tools/`를 지운다 | 역사와 문서를 한 저장소에 유지. 옛 상태는 태그로 언제든 꺼내 봄 |
| D0-3 | 옛 계획·QA 문서는 `docs/legacy/`로 옮긴다. `CLAUDE.md`·`AGENTS.md`·`PLAN.md`는 새 계획을 가리키도록 다시 쓴다 | 에이전트가 옛 규칙(복셀, `PLAN.md`)을 따르지 않게 |
| D0-4 | `public/audio/`(57MB, 옛 BGM·효과음·음성)는 지우지 않고 그대로 둔다. 쓸지는 단계 2에서 정한다 | 코드가 아니라 소재. 다시 받기 번거로움 |
| D0-5 | 높이 데이터는 PNG가 아니라 **원시 16비트 파일(`height.u16`) + `stage.json`** | 브라우저 캔버스는 PNG를 8비트로만 읽음. 16비트 PNG를 쓰려면 디코더 라이브러리가 필요함. 원시 파일은 읽기 쉽고 서버 압축(gzip/brotli)이 잘 됨. **진행 중 변경:** `splat`·`mask`도 원시 바이트(`.u8`, 표본마다 RGBA 4바이트)로 바꿈 — 캔버스가 PNG 알파를 미리 곱해 알파 0인 곳의 색을 잃기 때문 (보고서 §4) |
| D0-6 | 새 저장 키 접두사는 `abraham2.` | 같은 도메인에 배포하면 옛 저장과 섞이지 않게 (저장 자체는 단계 3) |
| D0-7 | 새 런타임 의존성은 `three`만. 개발 의존성은 `typescript`·`vite`·`vitest`·`puppeteer-core` 유지 | 필요할 때 하나씩 늘린다 |

## 4. 작업 (순서대로)

### 0-1 보존과 브랜치 — 사용자 승인 후
- `main`에 태그 `legacy-v1`, 브랜치 `reboot` 생성. 로컬만, 푸시하지 않음.

### 0-2 정리
- `reboot`에서 삭제: `src/`, `tests/`, `tools/`(전부), `index.html`의 옛 내용.
- 이동: `docs/*.md`(reboot 제외)와 `docs/qa/` → `docs/legacy/`.
- 다시 씀: `CLAUDE.md`(새 계획 문서 지도, 규칙: 로우폴리·터레인, 프레임당 할당 금지, 장면은 데이터, 커밋은 지시 후), `AGENTS.md`(CLAUDE.md를 가리킴), `PLAN.md`(삭제 또는 `docs/reboot/README.md`를 가리키는 한 줄).
- `package.json` 스크립트 초기화: `dev`, `build`, `test`, `stage:export`, `stage:check`, `qa:smoke`.
- `vite.config.ts`의 옛 주석·설정(복셀 빌드 때문에 늘린 테스트 시간·워커 수) 정리.

### 0-3 코드 골격
```
src/
  main.ts                 부트: 렌더러 → 무대 로드 → 뷰어 루프
  core/
    loop.ts               rAF 루프, 프레임 시간, 오류 격리 (할당 0)
    diagnostics.ts        오류 기록 (새로 작성)
    rng.ts                시드 난수 (지형 흔들기용)
  world/
    terrain/
      heightfield.ts      height.u16 읽기, 높이 조회(쌍선형 + 메시 일치 조회)
      terrainMesh.ts      하이트필드 → 불규칙 삼각 격자 → 면 단위 색 메시, 청크 분할
      terrainColor.ts     경사·높이·스플랫 → 면 색 (팔레트 표)
    stage/
      stageManifest.ts    stage.json 형식·검증
      stageLoader.ts      터레인 + props.glb 로드, 해제
      markers.ts          마커 이름 규칙 해석 (spawn_/gate_/act_/cam_/path_)
  dev/
    viewer.ts             개발 뷰어: 카메라 자동 회전·자유 시점, 통계 표시, ?stage= 선택
    hooks.ts              헤드리스 검사용 window.__reboot (개발 빌드에서만)
tests/
  heightfield.test.ts  terrainMesh.test.ts  terrainColor.test.ts
  stageManifest.test.ts  markers.test.ts  loop.test.ts
tools/
  blender/
    make_test_dunes.py    테스트 무대 .blend를 스크립트로 생성
    export_stage.py       .blend → height.u16 / splat.u8 / mask.u8 / props.glb / stage.json
  stages/
    check-stage.mjs       무대 폴더 검사 (외부 라이브러리 없이 glb 헤더·JSON 청크 파싱)
  qa/
    smoke.mjs             미리보기 서버 → 헤드리스 크롬 → 무대 로드 확인·통계·스크린샷
art/stages/test_dunes.blend
public/stages/test_dunes/  stage.json, height.u16, splat.u8, mask.u8, props.glb
```
빈 폴더는 만들지 않는다(05 문서 §5.3의 나머지 폴더는 쓰일 때 만든다).

### 0-4 무대 형식 v0 (`stage.json`)
아래 `//` 주석은 설명용이고 실제 파일에는 넣지 않는다.
```jsonc
{
  "id": "test_dunes",
  "version": 0,
  "terrain": {
    "size": [256, 256],          // 미터 (X, Z)
    "grid": [129, 129],          // 높이 표본 수 → 칸 2m
    "height": { "file": "height.u16", "min": -2, "max": 38 },
    "splat": "splat.u8",         // R 모래, G 흙·길, B 풀, A 바위
    "mask": "mask.u8",            // R 걸을 수 있음, G 식생 밀도, B 물, A 예비
    "palette": { "sand": "#d9b98a", "dirt": "#a87b52", "grass": "#8a9a5b", "rock": "#8c7f74" },
    "jitter": 0.3,               // 칸 대비 정점 흔들기 비율
    "seed": 7
  },
  "props": "props.glb",
  "sun": { "dir": [-0.4, -1, -0.3], "time": "afternoon" }
}
```

### 0-5 터레인 v0 — 동작 규칙
- **메시**: 표본 격자의 정점을 XZ로 칸의 ±`jitter`/2 안에서 시드 고정으로 흔든다(가장자리 정점은 고정). 칸마다 대각선 방향을 바꿔 가며 삼각형 2개. 인덱스 없는 지오메트리로 면 법선(평면 셰이딩), 정점 색은 면 색으로 3번 반복.
- **청크**: 32×32칸 단위로 메시를 나눠 화면 밖 청크는 그리지 않는다.
- **면 색**: 면 중심에서 스플랫 4채널 가중 평균 → 경사가 35°를 넘으면 바위 쪽으로 기울임 → 같은 시드로 명도를 ±4% 흔듦. 단계 0은 색 규칙이 '돌아가는지'만 본다(아름다움은 단계 1).
- **높이 조회**: `heightAt(x, z)`는 **메시와 정확히 같은 값**을 돌려준다. 해당 칸과 이웃 칸의 삼각형에서 점을 포함하는 삼각형을 찾아 무게중심 보간. 할당 0.
- **재질**: 단계 0은 `MeshLambertMaterial({ vertexColors: true })` + 반구광 + 해 1개 + 안개. 툰 셰이딩은 단계 1.

### 0-6 Blender 파이프라인
- 실행: `/Applications/Blender.app/Contents/MacOS/Blender -b art/stages/<id>.blend --python tools/blender/export_stage.py -- --out public/stages/<id>` (Blender 4.0.2 설치 확인함). `npm run stage:export -- <id>`로 감싼다.
- `.blend` 규칙: 지형 객체 이름 `TERRAIN`(세분한 평면 + 조각/변위), 땅 종류는 `TERRAIN`의 정점 색 속성 `splat`, 마스크는 정점 색 속성 `mask`. 소품은 컬렉션 `PROPS`, 마커는 컬렉션 `MARKERS`의 빈 객체(이름 규칙). 사용자 속성은 glTF extras로 내보냄.
- `export_stage.py`: `TERRAIN`을 격자로 레이캐스트해 높이를 굽고(`height.u16`), 정점 색을 같은 격자로 굽고(`splat.u8`·`mask.u8`), `PROPS`+`MARKERS`만 glb로 내보내고, `stage.json`을 쓴다.
- `make_test_dunes.py`: 빈 파일에서 테스트 무대를 만든다. 노이즈 모래언덕 + 길 한 줄 + 경사진 바위 언덕, 소품은 단순한 바위 5개와 기둥 1개, 마커 `spawn_player`·`cam_overview`·`act_test`.

### 0-7 무대 검사기 (`npm run stage:check -- <id>`)
검사: `stage.json` 형식 · `height.u16` 크기 = grid 곱 × 2바이트 · PNG 크기가 grid와 맞음 · glb 헤더·JSON 청크 유효 · 삼각형 수·재질 수(예산 경고) · 마커 이름 규칙(모르는 접두사 금지, `spawn_player` 필수).

### 0-8 뷰어와 스모크 검사
- 뷰어: `npm run dev` → `?stage=test_dunes`. 카메라가 천천히 돌고(자유 시점 전환 가능), 구석에 fps·삼각형·드로우콜·지형 생성 시간 표시. 마커는 작은 색 막대로 보임.
- `npm run qa:smoke`: 빌드 → 미리보기 서버 → 헤드리스 크롬(데스크톱 1280×720, 모바일 에뮬레이션 390×844) → `window.__reboot.state()`로 무대 로드 확인 → 통계 기록 → 스크린샷.

## 5. 아웃풋

| 아웃풋 | 자리 |
|---|---|
| 태그 `legacy-v1`, 브랜치 `reboot` | git (로컬) |
| 정리된 저장소, 새 `CLAUDE.md`·`AGENTS.md` | 루트 |
| 옛 문서 | `docs/legacy/` |
| 코드 골격 + 터레인 v0 + 무대 로더 v0 + 단위 테스트 | `src/`, `tests/` |
| Blender 스크립트 2개, 무대 검사기, 스모크 검사 | `tools/` |
| 테스트 무대 원본과 내보낸 파일 | `art/stages/test_dunes.blend`, `public/stages/test_dunes/` |
| 스크린샷 4장 (데스크톱·모바일 × 오후·해 질 녘) | `docs/reboot/shots/stage0/` |
| 보고서: 한 일, 빌드·테스트 결과, 통계(지형 생성 시간·삼각형·드로우콜·fps·파일 크기), 문제, 단계 1에 넘길 것 | `docs/reboot/reports/stage0.md` |

## 6. 합격 기준

1. `npm run build`(타입 검사 + 테스트 + 빌드) 통과.
2. 단위 테스트: 높이 조회가 무작위 1,000점에서 메시 레이캐스트와 1cm 안으로 일치 · 지형 생성이 같은 시드에서 같은 결과 · 무대 형식 검증이 잘못된 파일을 거른다 · 마커 이름 해석.
3. `stage:export`로 `.blend` → 무대 폴더가 사람 손 없이 다시 만들어진다(두 번 돌려도 같은 결과).
4. `stage:check test_dunes` 통과.
5. `qa:smoke` 통과: 데스크톱·모바일 에뮬레이션에서 무대가 뜨고 스크린샷이 남는다.
6. 지형 생성 1초 이하(이 Mac 기준), 테스트 무대 데스크톱 60fps.

**정직한 한계**: 모바일은 헤드리스 에뮬레이션이라 실제 폰의 성능이 아니다. 실제 폰 측정은 단계 1에서, 사용자 폰으로 로컬 네트워크 미리보기에 접속해 확인하는 방법을 제안한다(배포 없이).

## 7. 단계 0이 끝나고 평가할 것

결과 평가 때 아래를 함께 본다. 이것이 단계 1 계획의 재료다.

- Blender 헤드리스 파이프라인이 믿을 만한가 (내보내기 시간, 재현성, Blender 4.0.2로 충분한가)
- 면 단위 색 지형의 첫인상: 격자 무늬가 보이는가, 흔들기 정도, 칸 크기 2m가 맞는가
- 지형 생성 시간과 메모리: 웹 워커가 필요한가
- 무대 형식·마커 규칙이 단계 1 장면(장막 실내 + 바벨 평원)을 담기에 모자라지 않은가
- 단계 1에서 새로 필요한 것: 툰 셰이딩, 식생 흩뿌리기, 원경 실루엣, 인물 로드, 실제 폰 측정

## 8. 위험과 대응

| 위험 | 대응 |
|---|---|
| Blender 4.0.2의 glTF 내보내기 옵션이 기대와 다름 | 0-6에서 먼저 시험 내보내기. 막히면 4.2 LTS 설치를 제안 |
| 흔든 정점 때문에 높이 조회가 복잡해짐 | 이웃 칸까지 삼각형 검사(최대 18개), 테스트로 메시와 일치를 보장 |
| 옛 테스트가 사라져 테스트 수가 크게 줄어듦 | 의도된 일이다. 새 게임의 테스트는 새 코드와 함께 늘어난다 |
| 옛 QA 도구를 지워서 헤드리스 검사 방법을 잃음 | `smoke.mjs`를 새로 짜되, 옛 `tools/qa/lib.mjs`의 크롬 실행 방식을 참고(태그에서 읽음) |

## 9. 승인 요청 항목

1. D0-1 ~ D0-7
2. 태그·브랜치 생성과 `reboot` 브랜치에서의 삭제·이동(0-1, 0-2)

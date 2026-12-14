import { describe, expect, it } from 'vitest';
import { parseStageManifest } from '../src/world/stage/stageManifest.ts';
import { validManifest } from './helpers.ts';

const bad = (mutate: (m: Record<string, any>) => void) => {
  const m = JSON.parse(JSON.stringify(validManifest()));
  mutate(m);
  return parseStageManifest(m);
};

describe('stage.json 검증', () => {
  it('올바른 파일은 통과', () => {
    expect(parseStageManifest(validManifest()).ok).toBe(true);
    expect(parseStageManifest({ ...validManifest(), props: null }).ok).toBe(true);
    const m = validManifest();
    m.terrain.splatGrid = [513, 513];
    expect(parseStageManifest(m).ok).toBe(true);
  });

  it.each([
    ['id 대문자', (m: any) => { m.id = 'Test'; }],
    ['버전', (m: any) => { m.version = 1; }],
    ['격자 1', (m: any) => { m.terrain.grid = [1, 10]; }],
    ['격자 실수', (m: any) => { m.terrain.grid = [10.5, 10]; }],
    ['높이 범위', (m: any) => { m.terrain.height.max = m.terrain.height.min; }],
    ['경로 탈출', (m: any) => { m.terrain.height.file = '../x.u16'; }],
    ['팔레트', (m: any) => { m.terrain.palette.rock = 'gray'; }],
    ['땅 종류 지도 격자', (m: any) => { m.terrain.splatGrid = [1, 513]; }],
    ['jitter', (m: any) => { m.terrain.jitter = 0.9; }],
    ['해가 위를 봄', (m: any) => { m.sun.dir = [0, 1, 0]; }],
  ])('%s → 거부', (_name, mutate) => {
    const r = bad(mutate);
    expect(r.ok).toBe(false);
  });

  it('객체가 아니면 거부', () => {
    expect(parseStageManifest(null).ok).toBe(false);
    expect(parseStageManifest([]).ok).toBe(false);
  });
});

/** 오류 기록. 삼키지 않고 남긴다 — 화면에 알릴지는 부르는 쪽이 정한다. */

export interface DiagEntry { where: string; message: string; at: number }

const LIMIT = 50;
const entries: DiagEntry[] = [];

export function noteError(where: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  entries.push({ where, message, at: Date.now() });
  if (entries.length > LIMIT) entries.shift();
  console.error(`[${where}]`, err);
}

export function diagnostics(): ReadonlyArray<DiagEntry> {
  return entries;
}

export function __clearDiagnostics(): void {
  entries.length = 0;
}

import { diagnostics } from '../core/diagnostics.ts';
import type { ViewerState } from './viewer.ts';

declare global {
  interface Window {
    __reboot?: { state(): ViewerState & { diagnostics: number } };
  }
}

/**
 * 헤드리스 검사용 읽기 전용 상태. 개발 서버이거나 주소에 ?qa=1 이 있을 때만 단다.
 * (스모크 검사는 빌드한 결과물을 미리보기 서버로 돌리므로 qa=1 이 필요하다.)
 */
export function installHooks(state: ViewerState): void {
  const qa = new URLSearchParams(location.search).get('qa') === '1';
  if (!import.meta.env.DEV && !qa) return;
  window.__reboot = { state: () => ({ ...state, diagnostics: diagnostics().length }) };
}

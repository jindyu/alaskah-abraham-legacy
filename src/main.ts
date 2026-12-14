import { noteError } from './core/diagnostics.ts';
import { installHooks } from './dev/hooks.ts';
import { startViewer } from './dev/viewer.ts';

// 단계 0: 게임 대신 무대 뷰어를 띄운다.
const root = document.getElementById('game');
if (!root) throw new Error('#game not found');

window.addEventListener('error', (e) => noteError('window', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => noteError('promise', e.reason));

installHooks(startViewer(root));

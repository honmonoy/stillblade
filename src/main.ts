import { GAME_HEIGHT, GAME_WIDTH } from './core/Constants';
import { Game } from './core/Game';

/**
 * 入口文件：
 * - 桌面端：底层像素画布保持整数倍锐利缩放，顶层 UI 画布按 DPR 同步对齐
 * - 手机端：无论手机是否锁定竖屏，自动切换横屏满屏视野（竖屏自动旋转 90° 横屏）并支持一键全屏
 */
const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const uiCanvas = document.getElementById('ui-canvas') as HTMLCanvasElement | null;
const fsBtn = document.getElementById('btn-fullscreen') as HTMLButtonElement | null;

if (!gameCanvas || !uiCanvas) {
  throw new Error('未找到 #game-canvas 或 #ui-canvas 元素');
}

gameCanvas.width = GAME_WIDTH;
gameCanvas.height = GAME_HEIGHT;

const game = new Game(gameCanvas, uiCanvas);

function resizeCanvases(): void {
  const isTouch = document.body.classList.contains('is-touch');
  const isPortrait = window.innerHeight > window.innerWidth;
  const forceLandscape = isTouch && isPortrait;
  document.body.classList.toggle('force-landscape', forceLandscape);

  let cssW: number;
  let cssH: number;

  if (isTouch) {
    // 手机端永远按横屏宽高铺满视野（竖屏时容器已旋转 90°，宽=视口高，高=视口宽）
    const stageW = forceLandscape ? window.innerHeight : window.innerWidth;
    const stageH = forceLandscape ? window.innerWidth : window.innerHeight;
    const ratio = Math.min(stageW / GAME_WIDTH, stageH / GAME_HEIGHT);
    cssW = Math.floor(GAME_WIDTH * ratio);
    cssH = Math.floor(GAME_HEIGHT * ratio);
  } else {
    const maxW = Math.max(GAME_WIDTH, window.innerWidth - 48);
    const maxH = Math.max(GAME_HEIGHT, window.innerHeight - 96);
    const intScale = Math.floor(Math.min(maxW / GAME_WIDTH, maxH / GAME_HEIGHT));
    if (intScale >= 2) {
      cssW = GAME_WIDTH * intScale;
      cssH = GAME_HEIGHT * intScale;
    } else {
      const ratio = Math.min(maxW / GAME_WIDTH, maxH / GAME_HEIGHT);
      cssW = Math.floor(GAME_WIDTH * ratio);
      cssH = Math.floor(GAME_HEIGHT * ratio);
    }
  }

  gameCanvas!.style.width = `${cssW}px`;
  gameCanvas!.style.height = `${cssH}px`;
  game.ui.syncSize(cssW, cssH);
}

if (fsBtn) {
  fsBtn.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
        // 尝试锁定系统横屏（安卓 Chrome/Edge 原生支持，不支持的浏览器静默忽略）
        const ori = screen.orientation as ScreenOrientation & {
          lock?: (orientation: string) => Promise<void>;
        };
        await ori?.lock?.('landscape').catch(() => {});
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // iOS Safari 等不支持 Fullscreen API 时已由 force-landscape 自动旋转兜底
    } finally {
      setTimeout(resizeCanvases, 100);
    }
  });
}

resizeCanvases();
window.addEventListener('resize', resizeCanvases);
window.addEventListener('orientationchange', () => {
  setTimeout(resizeCanvases, 120);
});
document.addEventListener('fullscreenchange', () => {
  if (fsBtn) {
    fsBtn.textContent = document.fullscreenElement ? '✕ 退全屏' : '⛶ 全屏';
  }
  setTimeout(resizeCanvases, 100);
});

void game.start();

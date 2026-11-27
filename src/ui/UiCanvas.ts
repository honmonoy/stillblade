import { GAME_HEIGHT, GAME_WIDTH } from '../core/Constants';

export interface TextOptions {
  size: number;
  color: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  bold?: boolean;
  mono?: boolean;
  shadow?: boolean;
  alpha?: number;
}

/**
 * 高清 DPR UI 渲染层包装器
 * 底层 #game-canvas 保持 384×216 纯正像素画渲染，
 * 上层 #ui-canvas 以原生显示分辨率 × devicePixelRatio 渲染所有中英文文字与清晰 UI 边框，
 * 同时对外仍使用 384×216 虚拟坐标，保证与像素世界绝对对齐且文字零模糊。
 */
export class UiCanvas {
  public readonly ctx: CanvasRenderingContext2D;
  public scale = 3;
  private cssWidth = GAME_WIDTH * 3;
  private cssHeight = GAME_HEIGHT * 3;

  constructor(public readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法获取 UI Canvas 2D 上下文');
    }
    this.ctx = ctx;
  }

  /** 同步尺寸为与像素画布一致的显示宽高，并乘以 devicePixelRatio */
  public syncSize(cssW: number, cssH: number): void {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.cssWidth = cssW;
    this.cssHeight = cssH;
    this.scale = cssW / GAME_WIDTH;

    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public clear(): void {
    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }

  public fillRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    const s = this.scale;
    this.ctx.save();
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(x * s), Math.round(y * s), Math.round(w * s), Math.round(h * s));
    this.ctx.restore();
  }

  public strokeRect(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    lineWidth = 1,
    alpha = 1
  ): void {
    const s = this.scale;
    this.ctx.save();
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = Math.max(1, lineWidth * (s * 0.45));
    this.ctx.strokeRect(
      Math.round(x * s) + 0.5,
      Math.round(y * s) + 0.5,
      Math.round(w * s) - 1,
      Math.round(h * s) - 1
    );
    this.ctx.restore();
  }

  /** 以关闭抗锯齿的方式绘制锐利像素图标 */
  public drawSprite(
    img: HTMLImageElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    alpha = 1
  ): void {
    const s = this.scale;
    this.ctx.save();
    this.ctx.imageSmoothingEnabled = false;
    if (alpha !== 1) this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(
      img,
      sx,
      sy,
      sw,
      sh,
      Math.round(dx * s),
      Math.round(dy * s),
      Math.round(dw * s),
      Math.round(dh * s)
    );
    this.ctx.restore();
  }

  /** 测量文字在虚拟坐标系下的逻辑宽度 */
  public measureTextWidth(str: string, size: number, bold = false, mono = false): number {
    const px = Math.max(10, Math.round(size * this.scale));
    const family = mono
      ? '"Consolas", "Courier New", monospace'
      : '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
    this.ctx.font = `${bold ? '700' : '500'} ${px}px ${family}`;
    return this.ctx.measureText(str).width / this.scale;
  }

  /** 以原生高分辨率绘制清晰文字（带轻量阴影提升对比度） */
  public text(str: string, x: number, y: number, opts: TextOptions): void {
    const s = this.scale;
    const px = Math.max(10, Math.round(opts.size * s));
    const family = opts.mono
      ? '"Consolas", "Courier New", monospace'
      : '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

    this.ctx.save();
    if (opts.alpha !== undefined) this.ctx.globalAlpha = opts.alpha;
    this.ctx.font = `${opts.bold ? '700' : '500'} ${px}px ${family}`;
    this.ctx.textAlign = opts.align ?? 'left';
    this.ctx.textBaseline = opts.baseline ?? 'alphabetic';

    const rx = Math.round(x * s);
    const ry = Math.round(y * s);

    if (opts.shadow !== false) {
      this.ctx.fillStyle = 'rgba(8, 5, 16, 0.88)';
      const off = Math.max(1, Math.round(s * 0.45));
      this.ctx.fillText(str, rx + off, ry + off);
    }

    this.ctx.fillStyle = opts.color;
    this.ctx.fillText(str, rx, ry);
    this.ctx.restore();
  }

  public get virtualWidth(): number {
    return GAME_WIDTH;
  }

  public get virtualHeight(): number {
    return GAME_HEIGHT;
  }
}

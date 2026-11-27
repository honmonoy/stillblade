import type { AssetLoader } from '../core/AssetLoader';
import { GAME_HEIGHT, GAME_WIDTH, type LevelTheme } from '../core/Constants';

interface AmbientMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
}

/**
 * 多层视差背景 + 奇幻氛围环境微粒（森林萤火 / 地牢余烬）
 */
export class ParallaxBackground {
  private readonly motes: AmbientMote[] = [];
  private time = 0;

  constructor(private theme: LevelTheme) {
    for (let i = 0; i < 28; i++) {
      this.motes.push({
        x: Math.random() * GAME_WIDTH,
        y: Math.random() * GAME_HEIGHT,
        vx: (Math.random() - 0.5) * 10,
        vy: theme === 'forest' ? -4 - Math.random() * 7 : -12 - Math.random() * 18,
        size: Math.random() < 0.3 ? 2 : 1,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  public setTheme(theme: LevelTheme): void {
    this.theme = theme;
    for (const m of this.motes) {
      m.vy =
        theme === 'snow'
          ? 14 + Math.random() * 18
          : theme === 'forest'
            ? -4 - Math.random() * 7
            : -12 - Math.random() * 18;
    }
  }

  public update(dt: number): void {
    this.time += dt;
    for (const m of this.motes) {
      m.x += m.vx * dt + Math.sin(this.time * 1.8 + m.phase) * 5 * dt;
      m.y += m.vy * dt;
      if (m.y < -4) {
        m.y = GAME_HEIGHT + 4;
        m.x = Math.random() * GAME_WIDTH;
      } else if (m.y > GAME_HEIGHT + 4) {
        m.y = -4;
        m.x = Math.random() * GAME_WIDTH;
      }
      if (m.x < -4) m.x = GAME_WIDTH + 4;
      if (m.x > GAME_WIDTH + 4) m.x = -4;
    }
  }

  public render(ctx: CanvasRenderingContext2D, assets: AssetLoader, camX: number): void {
    if (this.theme === 'forest') {
      // 1. 暮色奇幻天空渐变
      const grad = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
      grad.addColorStop(0, '#1c2541');
      grad.addColorStop(0.45, '#3a506b');
      grad.addColorStop(0.85, '#6c7a89');
      grad.addColorStop(1, '#2d3a3a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

      ctx.fillStyle = 'rgba(255, 241, 198, 0.16)';
      ctx.beginPath();
      ctx.arc(312, 42, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff3cf';
      ctx.beginPath();
      ctx.arc(312, 42, 13, 0, Math.PI * 2);
      ctx.fill();

      this.drawRepeatingLayer(ctx, assets.get('bg_clouds'), camX * 0.08 + this.time * 4, 18, 0.55);
      this.drawRepeatingLayer(ctx, assets.get('bg_mountains_a'), camX * 0.18, GAME_HEIGHT - 134, 0.85);
      this.drawRepeatingLayer(ctx, assets.get('bg_mountains_b'), camX * 0.3, GAME_HEIGHT - 122, 0.92);
      this.drawRepeatingLayer(ctx, assets.get('bg_trees'), camX * 0.48, GAME_HEIGHT - 112, 1.0);
    } else if (this.theme === 'snow') {
      // 凛冬冰窟极光夜空主题
      const grad = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
      grad.addColorStop(0, '#0f1c33');
      grad.addColorStop(0.42, '#1d3a5c');
      grad.addColorStop(0.82, '#3d6b8e');
      grad.addColorStop(1, '#22384f');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

      // 极光微带
      ctx.fillStyle = 'rgba(114, 239, 221, 0.1)';
      ctx.fillRect(0, 26, GAME_WIDTH, 18);
      ctx.fillStyle = 'rgba(128, 237, 255, 0.08)';
      ctx.fillRect(0, 40, GAME_WIDTH, 14);

      this.drawRepeatingLayer(ctx, assets.get('bg_clouds'), camX * 0.06 + this.time * 3, 14, 0.48);
      this.drawRepeatingLayer(ctx, assets.get('bg_ice'), camX * 0.16, GAME_HEIGHT - 132, 0.92);
      this.drawRepeatingLayer(ctx, assets.get('bg_mountains_a'), camX * 0.3, GAME_HEIGHT - 118, 0.65);
    } else {
      // 余烬堡垒暗红火山氛围
      const grad = ctx.createLinearGradient(0, 0, 0, GAME_HEIGHT);
      grad.addColorStop(0, '#140c1c');
      grad.addColorStop(0.55, '#2b1429');
      grad.addColorStop(0.88, '#4e1d2a');
      grad.addColorStop(1, '#7a2520');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

      // 血月微光
      ctx.fillStyle = 'rgba(255, 92, 68, 0.14)';
      ctx.beginPath();
      ctx.arc(300, 48, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d9483b';
      ctx.beginPath();
      ctx.arc(300, 48, 14, 0, Math.PI * 2);
      ctx.fill();

      // 暗影山脊层
      this.drawRepeatingLayer(ctx, assets.get('bg_mountains_a'), camX * 0.14, GAME_HEIGHT - 136, 0.38);
      this.drawRepeatingLayer(ctx, assets.get('bg_mountains_b'), camX * 0.28, GAME_HEIGHT - 124, 0.45);

      // 远景堡垒立柱剪影（程序化像素哥特拱柱）
      ctx.fillStyle = 'rgba(22, 10, 26, 0.65)';
      const pillarSpacing = 72;
      const offset = -((camX * 0.4) % pillarSpacing);
      for (let x = offset - pillarSpacing; x < GAME_WIDTH + pillarSpacing; x += pillarSpacing) {
        const px = Math.round(x);
        ctx.fillRect(px, 0, 14, GAME_HEIGHT);
        ctx.fillRect(px - 4, 24, 22, 6);
        ctx.fillRect(px - 4, GAME_HEIGHT - 56, 22, 6);
      }

      // 底部炽热辉光
      const lavaGlow = ctx.createLinearGradient(0, GAME_HEIGHT - 44, 0, GAME_HEIGHT);
      lavaGlow.addColorStop(0, 'rgba(255, 90, 30, 0)');
      lavaGlow.addColorStop(1, 'rgba(255, 96, 36, 0.28)');
      ctx.fillStyle = lavaGlow;
      ctx.fillRect(0, GAME_HEIGHT - 44, GAME_WIDTH, 44);
    }

    // 6. 氛围微粒（萤火 / 飘雪 / 余烬）
    for (const m of this.motes) {
      const alpha = 0.38 + Math.sin(this.time * 4 + m.phase) * 0.3;
      ctx.fillStyle =
        this.theme === 'forest'
          ? `rgba(255, 236, 153, ${alpha})`
          : this.theme === 'snow'
            ? `rgba(225, 248, 255, ${alpha + 0.2})`
            : `rgba(255, 138, 66, ${alpha + 0.15})`;
      ctx.fillRect(Math.round(m.x), Math.round(m.y), m.size, m.size);
    }
  }

  private drawRepeatingLayer(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    scrollX: number,
    y: number,
    alpha: number
  ): void {
    const w = img.width;
    const startX = -(((scrollX % w) + w) % w);
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let x = startX; x < GAME_WIDTH; x += w) {
      ctx.drawImage(img, Math.round(x), Math.round(y));
    }
    ctx.restore();
  }
}

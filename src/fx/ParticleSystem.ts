import type { AssetLoader, ImageKey } from '../core/AssetLoader';
import type { UiCanvas } from '../ui/UiCanvas';

interface PixelParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface SpriteFx {
  key: ImageKey;
  x: number;
  y: number;
  frameW: number;
  frameH: number;
  frames: number;
  fps: number;
  age: number;
  flipX: boolean;
  scale: number;
}

interface GhostTrail {
  key: ImageKey;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  flipX: boolean;
  life: number;
  maxLife: number;
  tint: string;
}

interface FloatingText {
  text: string;
  x: number;
  y: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
}

interface SlashArc {
  x: number;
  y: number;
  angle: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

/**
 * 统一粒子与视觉反馈系统
 * 包含：程序像素微粒、现成精灵帧特效、360°挥剑弧光、擦弹蓝火花、弹反环、残影与高清漂浮文字
 */
export class ParticleSystem {
  private readonly particles: PixelParticle[] = [];
  private readonly spriteFxs: SpriteFx[] = [];
  private readonly ghosts: GhostTrail[] = [];
  private readonly texts: FloatingText[] = [];
  private readonly arcs: SlashArc[] = [];

  public clear(): void {
    this.particles.length = 0;
    this.spriteFxs.length = 0;
    this.ghosts.length = 0;
    this.texts.length = 0;
    this.arcs.length = 0;
  }

  public update(dt: number, realDt = dt): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = this.spriteFxs.length - 1; i >= 0; i--) {
      const fx = this.spriteFxs[i];
      fx.age += dt;
      if (fx.age >= fx.frames / fx.fps) {
        this.spriteFxs.splice(i, 1);
      }
    }

    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const g = this.ghosts[i];
      g.life -= dt;
      if (g.life <= 0) {
        this.ghosts.splice(i, 1);
      }
    }

    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i];
      a.life -= realDt;
      if (a.life <= 0) {
        this.arcs.splice(i, 1);
      }
    }

    // 漂浮提示文字使用真实时间淡出，慢动作时阅读丝滑不卡顿
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= realDt;
      if (t.life <= 0) {
        this.texts.splice(i, 1);
        continue;
      }
      t.y += t.vy * realDt;
      t.vy *= 0.94;
    }
  }

  /** 通用像素微粒爆发 */
  public burst(
    x: number,
    y: number,
    count: number,
    colors: string[],
    speedMin = 25,
    speedMax = 95,
    gravity = 240,
    lifeMin = 0.18,
    lifeMax = 0.45,
    size = 2
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = speedMin + Math.random() * (speedMax - speedMin);
      const maxLife = lifeMin + Math.random() * (lifeMax - lifeMin);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 20,
        gravity,
        size: Math.random() < 0.35 ? Math.max(1, size - 1) : size,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: maxLife,
        maxLife,
      });
    }
  }

  /** 落地/起跳尘土 */
  public spawnLandDust(x: number, y: number): void {
    this.spriteFxs.push({
      key: 'fx_dust',
      x,
      y: y - 22,
      frameW: 48,
      frameH: 48,
      frames: 8,
      fps: 22,
      age: 0,
      flipX: false,
      scale: 1,
    });
    for (let i = 0; i < 6; i++) {
      const dir = i % 2 === 0 ? -1 : 1;
      const maxLife = 0.2 + Math.random() * 0.18;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y - 1,
        vx: dir * (16 + Math.random() * 28),
        vy: -10 - Math.random() * 18,
        gravity: 60,
        size: 2,
        color: '#d9d2c5',
        life: maxLife,
        maxLife,
      });
    }
  }

  /** 空中二段跳青白气环特效 */
  public spawnDoubleJumpRing(x: number, y: number): void {
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const maxLife = 0.22 + Math.random() * 0.12;
      this.particles.push({
        x: x + Math.cos(angle) * 4,
        y: y - 2,
        vx: Math.cos(angle) * 58,
        vy: Math.sin(angle) * 16 + 12,
        gravity: 40,
        size: i % 2 === 0 ? 2 : 1,
        color: i % 2 === 0 ? '#ffffff' : '#80edff',
        life: maxLife,
        maxLife,
      });
    }
  }

  /** 奔跑足下扬尘 */
  public spawnRunDust(x: number, y: number, facing: 1 | -1): void {
    this.spriteFxs.push({
      key: 'fx_walk_dust',
      x: x - facing * 4,
      y: y - 8,
      frameW: 16,
      frameH: 16,
      frames: 8,
      fps: 20,
      age: 0,
      flipX: facing < 0,
      scale: 1,
    });
  }

  /** 剑击命中火花 */
  public spawnHitSpark(x: number, y: number, heavy = false): void {
    this.spriteFxs.push({
      key: 'fx_hit',
      x,
      y,
      frameW: 48,
      frameH: 48,
      frames: 5,
      fps: heavy ? 22 : 28,
      age: 0,
      flipX: Math.random() < 0.5,
      scale: heavy ? 1.0 : 0.75,
    });
    this.burst(
      x,
      y,
      heavy ? 14 : 8,
      heavy ? ['#fff7cc', '#ffd166', '#ff8c42'] : ['#ffffff', '#ffe680', '#ffb347'],
      40,
      heavy ? 135 : 95,
      190,
      0.16,
      0.34,
      2
    );
  }

  /** 金币/道具拾取闪光 */
  public spawnCollectSpark(x: number, y: number): void {
    this.spriteFxs.push({
      key: 'fx_coin_collect',
      x,
      y,
      frameW: 16,
      frameH: 16,
      frames: 10,
      fps: 24,
      age: 0,
      flipX: false,
      scale: 1,
    });
  }

  /** 感叹号预警动画（加分项 C） */
  public spawnAlert(x: number, y: number): void {
    this.spriteFxs.push({
      key: 'fx_exclamation',
      x,
      y,
      frameW: 16,
      frameH: 16,
      frames: 7,
      fps: 14,
      age: 0,
      flipX: false,
      scale: 1,
    });
  }

  /** 添加残影（用于无敌冲刺、重斩与 Boss 冲锋） */
  public spawnGhost(
    key: ImageKey,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    flipX: boolean,
    tint = 'rgba(130, 232, 255, 0.55)',
    life = 0.18
  ): void {
    this.ghosts.push({
      key,
      sx,
      sy,
      sw,
      sh,
      dx,
      dy,
      dw,
      dh,
      flipX,
      life,
      maxLife: life,
      tint,
    });
  }

  /** 篝火火星飘升 */
  public spawnEmber(x: number, y: number): void {
    const maxLife = 0.45 + Math.random() * 0.45;
    this.particles.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y - Math.random() * 6,
      vx: (Math.random() - 0.5) * 16,
      vy: -24 - Math.random() * 26,
      gravity: -8,
      size: Math.random() < 0.5 ? 2 : 1,
      color: Math.random() < 0.5 ? '#ffcf56' : '#ff6b35',
      life: maxLife,
      maxLife,
    });
  }

  /** 360° 朝鼠标挥剑亮青像素扇形剑气 */
  public spawnSlashArc(x: number, y: number, angle: number, color = '#72efdd', radius = 22): void {
    this.arcs.push({
      x,
      y,
      angle,
      radius,
      color,
      life: 0.16,
      maxLife: 0.16,
    });
  }

  /** 弹反成功青金爆发火花 */
  public spawnDeflectSpark(x: number, y: number): void {
    this.spawnHitSpark(x, y, true);
    this.burst(
      x,
      y,
      16,
      ['#ffffff', '#72efdd', '#48bfe3', '#ffe66d'],
      60,
      165,
      90,
      0.16,
      0.36,
      2
    );
    this.spawnText('弹反!', x, y - 10, '#72efdd', 0.65);
  }

  /** 擦弹刷新冲刺冷却蓝色电弧火花 */
  public spawnGrazeSpark(x: number, y: number): void {
    this.burst(
      x,
      y,
      14,
      ['#ffffff', '#4cc9f0', '#00bbf9', '#90e0ef'],
      45,
      135,
      30,
      0.18,
      0.34,
      2
    );
    this.spawnText('擦弹! 冲刺就绪', x, y - 12, '#4cc9f0', 0.72);
  }

  /** 盾牌正面弹刀火花 */
  public spawnClangSpark(x: number, y: number): void {
    this.burst(
      x,
      y,
      10,
      ['#ffffff', '#dee2e6', '#ffd166'],
      45,
      120,
      220,
      0.12,
      0.28,
      2
    );
    this.spawnText('格挡!', x, y - 8, '#e9ecef', 0.55);
  }

  /** 火球爆裂效果 */
  public spawnFireballExplosion(x: number, y: number): void {
    this.spawnHitSpark(x, y, true);
    this.burst(
      x,
      y,
      18,
      ['#fff3b0', '#ffba08', '#f48c06', '#e85d04', '#ff2a54'],
      45,
      145,
      140,
      0.2,
      0.42,
      2
    );
  }

  /** 炸弹/自爆史莱姆漫画大爆炸（复用 bomb_explosion.png 32×32×5） */
  public spawnBombExplosion(x: number, y: number): void {
    this.spriteFxs.push({
      key: 'fx_bomb_explosion',
      x,
      y,
      frameW: 32,
      frameH: 32,
      frames: 5,
      fps: 18,
      age: 0,
      flipX: false,
      scale: 2.0,
    });
    this.burst(
      x,
      y,
      24,
      ['#ffffff', '#fff3b0', '#ffba08', '#ff4d00', '#ff2a54'],
      55,
      180,
      160,
      0.22,
      0.5,
      3
    );
  }

  /** 黑铁大炮发射硝烟（复用 cannon_smoke.png 16×16×5） */
  public spawnCannonSmoke(x: number, y: number, dir: 1 | -1): void {
    this.spriteFxs.push({
      key: 'fx_cannon_smoke',
      x,
      y,
      frameW: 16,
      frameH: 16,
      frames: 5,
      fps: 18,
      age: 0,
      flipX: dir < 0,
      scale: 1.25,
    });
  }

  /** 狂暴天雷特效（复用 lightning.png 32×96×8，Boss 召唤援军劈下！） */
  public spawnLightning(x: number, groundY: number): void {
    this.spriteFxs.push({
      key: 'fx_lightning',
      x,
      y: groundY - 46,
      frameW: 32,
      frameH: 96,
      frames: 8,
      fps: 20,
      age: 0,
      flipX: Math.random() < 0.5,
      scale: 1,
    });
    this.burst(
      x,
      groundY - 4,
      14,
      ['#ffffff', '#e0aaff', '#c77dff', '#72efdd'],
      40,
      125,
      90,
      0.18,
      0.42,
      2
    );
  }

  /** 漂浮提示文字（如 弹反! / 擦弹!） */
  public spawnText(text: string, x: number, y: number, color = '#fff1a8', life = 0.85): void {
    this.texts.push({
      text,
      x,
      y,
      vy: -26,
      color,
      life,
      maxLife: life,
    });
  }

  /** 渲染角色身后的残影层 */
  public renderGhosts(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    for (const g of this.ghosts) {
      const ratio = g.life / g.maxLife;
      const img = assets.get(g.key);
      ctx.save();
      ctx.globalAlpha = ratio * 0.48;
      const rx = Math.round(g.dx - camX);
      const ry = Math.round(g.dy - camY);
      if (g.flipX) {
        ctx.translate(rx + g.dw, ry);
        ctx.scale(-1, 1);
        ctx.drawImage(img, g.sx, g.sy, g.sw, g.sh, 0, 0, g.dw, g.dh);
      } else {
        ctx.drawImage(img, g.sx, g.sy, g.sw, g.sh, rx, ry, g.dw, g.dh);
      }
      ctx.restore();
    }
  }

  /** 渲染前景特效、像素粒子与漂浮文字 */
  public renderForeground(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    // 1. 精灵帧特效
    for (const fx of this.spriteFxs) {
      const frame = Math.min(fx.frames - 1, Math.floor(fx.age * fx.fps));
      const img = assets.get(fx.key);
      const dw = Math.round(fx.frameW * fx.scale);
      const dh = Math.round(fx.frameH * fx.scale);
      const dx = Math.round(fx.x - dw / 2 - camX);
      const dy = Math.round(fx.y - dh / 2 - camY);
      ctx.save();
      if (fx.flipX) {
        ctx.translate(dx + dw, dy);
        ctx.scale(-1, 1);
        ctx.drawImage(img, frame * fx.frameW, 0, fx.frameW, fx.frameH, 0, 0, dw, dh);
      } else {
        ctx.drawImage(img, frame * fx.frameW, 0, fx.frameW, fx.frameH, dx, dy, dw, dh);
      }
      ctx.restore();
    }

    // 2. 360° 挥剑像素弧光
    for (const a of this.arcs) {
      const ratio = a.life / a.maxLife;
      const cx = Math.round(a.x - camX);
      const cy = Math.round(a.y - camY);
      ctx.save();
      ctx.globalAlpha = ratio * 0.92;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = Math.max(1.5, 4 * ratio);
      ctx.beginPath();
      ctx.arc(cx, cy, a.radius, a.angle - 0.95, a.angle + 0.95);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1, 1.8 * ratio);
      ctx.beginPath();
      ctx.arc(cx, cy, a.radius + 1, a.angle - 0.75, a.angle + 0.75);
      ctx.stroke();
      ctx.restore();
    }

    // 3. 程序微粒
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - camX), Math.round(p.y - camY), p.size, p.size);
      ctx.restore();
    }
  }

  /** 在高清 UI 层渲染漂浮文字，确保中英文清晰锐利 */
  public renderTexts(ui: UiCanvas, camX: number, camY: number): void {
    for (const t of this.texts) {
      const alpha = Math.min(1, (t.life / t.maxLife) * 1.6);
      ui.text(t.text, t.x - camX, t.y - camY, {
        size: 6.2,
        color: t.color,
        align: 'center',
        bold: true,
        alpha,
      });
    }
  }
}

import type { AssetLoader } from '../core/AssetLoader';
import type { AudioManager } from '../core/AudioManager';
import { type Rect, type WeaponSlot } from '../core/Constants';
import type { ParticleSystem } from '../fx/ParticleSystem';
import type { UiCanvas } from '../ui/UiCanvas';
import { Projectile } from './Projectile';

/** 致命地刺 / 倒挂尖刺（雪原主题自动切换晶莹冰刺 ice_spikes.png！） */
export class SpikeTrap {
  constructor(
    public readonly x: number,
    public readonly y: number,
    public readonly ceiling = false,
    public readonly icy = false
  ) {}

  public get rect(): Rect {
    if (this.ceiling) {
      return { x: this.x + 3, y: this.y, w: 10, h: 9 };
    }
    return { x: this.x + 3, y: this.y + 7, w: 10, h: 9 };
  }

  public render(ctx: CanvasRenderingContext2D, assets: AssetLoader, camX: number, camY: number): void {
    const dx = Math.round(this.x - camX);
    const dy = Math.round(this.y - camY);
    const img = assets.get(this.icy ? 'ice_spikes' : 'spikes');
    ctx.save();
    if (this.ceiling) {
      ctx.translate(dx + 8, dy + 8);
      ctx.scale(1, -1);
      ctx.drawImage(img, 0, 0, 16, 16, -8, -8, 16, 16);
      ctx.fillStyle = this.icy ? 'rgba(114, 239, 221, 0.52)' : 'rgba(255, 68, 92, 0.52)';
      ctx.fillRect(-5, -1, 2, 3);
      ctx.fillRect(3, -1, 2, 3);
    } else {
      ctx.drawImage(img, 0, 0, 16, 16, dx, dy, 16, 16);
      ctx.fillStyle = this.icy ? 'rgba(114, 239, 221, 0.52)' : 'rgba(255, 68, 92, 0.52)';
      ctx.fillRect(dx + 3, dy + 7, 2, 3);
      ctx.fillRect(dx + 11, dy + 7, 2, 3);
    }
    ctx.restore();
  }
}

/**
 * 像素黑铁大炮（复用 cannon.png 3 帧蓄力/后坐力动画 + cannon_smoke.png 硝烟）
 * 按稳定节拍发射慢速火球，用于必擦弹宽岩浆接力与回程弹反！
 */
export class FireballTurret {
  private timer: number;
  private recoilTimer = 0;
  private readonly interval = 1.48;

  constructor(
    public readonly x: number,
    public readonly y: number,
    public readonly dir: 1 | -1 = -1
  ) {
    this.timer = 0.25;
  }

  public update(
    worldDt: number,
    projectiles: Projectile[],
    particles: ParticleSystem,
    audio: AudioManager
  ): void {
    if (this.recoilTimer > 0) this.recoilTimer = Math.max(0, this.recoilTimer - worldDt);
    this.timer -= worldDt;
    if (this.timer <= 0) {
      this.timer = this.interval;
      this.recoilTimer = 0.22;
      const sx = this.x + (this.dir > 0 ? 16 : -8);
      const sy = this.y + 1;
      projectiles.push(
        new Projectile('fireball', false, sx, sy, this.dir * 98, 0, 10, 10, 5.2)
      );
      particles.spawnCannonSmoke(sx + 4, sy + 5, this.dir);
      audio.playSfx('sfx_explosion', 0.18, 1.5);
    }
  }

  public render(ctx: CanvasRenderingContext2D, assets: AssetLoader, camX: number, camY: number): void {
    const img = assets.get('cannon');
    // cannon.png 96x64 (32x32 网格，行0：f0待机、f1蓄力鼓胀、f2发射后坐力，默认朝左)
    let frame = 0;
    if (this.recoilTimer > 0) frame = 2;
    else if (this.timer < 0.3) frame = 1;

    const dx = Math.round(this.x - 8 - camX);
    const dy = Math.round(this.y - 12 - camY);
    ctx.save();
    if (this.dir > 0) {
      ctx.translate(dx + 32, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(img, frame * 32, 0, 32, 32, 0, 0, 32, 32);
    } else {
      ctx.drawImage(img, frame * 32, 0, 32, 32, dx, dy, 32, 32);
    }
    ctx.restore();
  }
}

/** 轨道旋转锯轮 */
export class Sawblade {
  private readonly startX: number;
  private readonly startY: number;
  private readonly range: number;
  private readonly vertical: boolean;
  private animTime = 0;
  public x: number;
  public y: number;

  constructor(x: number, y: number, vertical = false, range = 26, phaseOffset = 0) {
    this.startX = x;
    this.startY = y + 2;
    this.x = x;
    this.y = y + 2;
    this.vertical = vertical;
    this.range = range;
    this.animTime = phaseOffset;
  }

  public get rect(): Rect {
    return { x: this.x - 9, y: this.y - 9, w: 18, h: 18 };
  }

  public update(worldDt: number): void {
    this.animTime += worldDt;
    if (this.vertical) {
      this.y = this.startY + Math.sin(this.animTime * 2.3) * this.range;
    } else {
      this.x = this.startX + Math.sin(this.animTime * 2.4) * this.range;
    }
  }

  public render(ctx: CanvasRenderingContext2D, assets: AssetLoader, camX: number, camY: number): void {
    if (this.vertical) {
      const rx = Math.round(this.startX - 1 - camX);
      const ry = Math.round(this.startY - this.range - camY);
      ctx.fillStyle = '#2a2238';
      ctx.fillRect(rx, ry, 3, this.range * 2);
      ctx.fillStyle = '#ff4d6d';
      ctx.fillRect(rx, ry, 3, 3);
      ctx.fillRect(rx, ry + this.range * 2 - 3, 3, 3);
    } else {
      const rx = Math.round(this.startX - this.range - camX);
      const ry = Math.round(this.startY + 8 - camY);
      ctx.fillStyle = '#2a2238';
      ctx.fillRect(rx, ry, this.range * 2, 3);
      ctx.fillStyle = '#ff4d6d';
      ctx.fillRect(rx, ry, 3, 3);
      ctx.fillRect(rx + this.range * 2 - 3, ry, 3, 3);
    }

    const img = assets.get('saw');
    const idx = Math.floor(this.animTime * 24) % 3;
    const sx = idx === 2 ? 34 : 0;
    const sy = idx === 0 ? 0 : 34;
    ctx.drawImage(
      img,
      sx,
      sy,
      34,
      34,
      Math.round(this.x - 13 - camX),
      Math.round(this.y - 13 - camY),
      26,
      26
    );
  }
}

/** 弹跳弹簧垫 */
export class BouncePad {
  private animTimer = 0;

  constructor(
    public readonly x: number,
    public readonly y: number
  ) {}

  public get rect(): Rect {
    return { x: this.x + 1, y: this.y + 4, w: 14, h: 12 };
  }

  public trigger(): void {
    this.animTimer = 0.28;
  }

  public update(realDt: number): void {
    if (this.animTimer > 0) this.animTimer = Math.max(0, this.animTimer - realDt);
  }

  public render(ctx: CanvasRenderingContext2D, assets: AssetLoader, camX: number, camY: number): void {
    const img = assets.get('bounce_pad');
    let frame = 0;
    if (this.animTimer > 0) {
      const p = 1 - this.animTimer / 0.28;
      if (p < 0.2) frame = 3;
      else if (p < 0.65) frame = 2;
      else frame = 1;
    }
    ctx.drawImage(
      img,
      frame * 16,
      0,
      16,
      32,
      Math.round(this.x - camX),
      Math.round(this.y - 16 - camY),
      16,
      32
    );
  }
}

/** 场内可拾取武器（高对比亮青/亮金渲染，祭坛魔剑自带冲天青色光柱） */
export class DroppedWeapon {
  public picked = false;
  private animTime = 0;

  constructor(
    public readonly kind: WeaponSlot,
    public x: number,
    public y: number,
    public readonly ammo: number,
    public readonly stuckAngle = -Math.PI / 4,
    public readonly isAltarSword = false
  ) {}

  public get rect(): Rect {
    const pad = this.isAltarSword ? 13 : 9;
    return { x: this.x - pad, y: this.y - pad, w: pad * 2, h: pad * 2 };
  }

  public get label(): string {
    if (this.kind === 'sword') return this.isAltarSword ? '拔起魔剑!' : '魔剑';
    if (this.kind === 'bow') return `短弓(${this.ammo})`;
    return `法杖(${this.ammo})`;
  }

  public update(realDt: number): void {
    this.animTime += realDt;
  }

  public render(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (this.picked) return;
    const cx = Math.round(this.x - camX);
    const bob = this.kind === 'sword' ? 0 : Math.sin(this.animTime * 5) * 2;
    const cy = Math.round(this.y + bob - camY);
    const pulse = 0.55 + Math.sin(this.animTime * 7) * 0.35;

    ctx.save();
    if (this.isAltarSword) {
      const grad = ctx.createLinearGradient(cx, cy - 110, cx, cy + 12);
      grad.addColorStop(0, 'rgba(72, 239, 221, 0)');
      grad.addColorStop(0.55, `rgba(72, 239, 221, ${0.18 + pulse * 0.14})`);
      grad.addColorStop(1, `rgba(255, 255, 255, ${0.35 + pulse * 0.2})`);
      ctx.fillStyle = grad;
      ctx.fillRect(cx - 9, cy - 110, 18, 122);
    }

    const glowColor =
      this.kind === 'sword'
        ? `rgba(72, 239, 221, ${pulse * 0.52})`
        : this.kind === 'bow'
          ? `rgba(114, 239, 221, ${pulse * 0.42})`
          : `rgba(255, 186, 8, ${pulse * 0.45})`;
    ctx.fillStyle = glowColor;
    ctx.beginPath();
    ctx.arc(cx, cy, this.isAltarSword ? 13 : this.kind === 'sword' ? 10 : 8, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(cx, cy);
    if (this.kind === 'sword') {
      ctx.rotate(this.stuckAngle);
      ctx.fillStyle = '#0c1b2a';
      ctx.fillRect(-7, -3, 16, 6);
      ctx.fillStyle = '#72efdd';
      ctx.fillRect(-2, -2, 10, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-1, -1, 8, 1);
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(-4, -4, 2, 8);
      ctx.fillStyle = '#a47148';
      ctx.fillRect(-7, -1, 3, 2);
    } else if (this.kind === 'bow') {
      ctx.strokeStyle = '#72efdd';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(-1, 0, 6, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(0, 6);
      ctx.stroke();
      ctx.fillStyle = '#ffe66d';
      ctx.fillRect(-3, -1, 9, 2);
    } else {
      ctx.rotate(-0.55);
      ctx.fillStyle = '#d4a373';
      ctx.fillRect(-7, -1, 13, 2);
      ctx.fillStyle = '#ff5400';
      ctx.fillRect(4, -3, 5, 6);
      ctx.fillStyle = '#fff3b0';
      ctx.fillRect(5, -2, 3, 4);
    }
    ctx.restore();
  }

  public renderLabel(ui: UiCanvas, camX: number, camY: number, showHint: boolean): void {
    if (this.picked || !showHint) return;
    const color =
      this.kind === 'sword' ? '#72efdd' : this.kind === 'bow' ? '#80edff' : '#ffd166';
    ui.text(this.label, this.x - camX, this.y - (this.isAltarSword ? 16 : 12) - camY, {
      size: this.isAltarSword ? 6.2 : 5.2,
      color,
      align: 'center',
      bold: true,
    });
  }
}

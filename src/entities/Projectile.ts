import type { AssetLoader } from '../core/AssetLoader';
import type { AudioManager } from '../core/AudioManager';
import { type Rect, type WeaponSlot } from '../core/Constants';
import type { ParticleSystem } from '../fx/ParticleSystem';
import type { Tilemap } from '../world/Tilemap';
import { DroppedWeapon } from './Objects';

export type ProjectileKind = 'arrow' | 'fireball' | 'mega_orb' | 'thrown_sword' | 'thrown_weapon';

/**
 * 360° 全方向战术弹幕与投掷武器实体
 * - arrow / fireball：支持魔剑左键精准朝鼠标方向弹反（敌→友）+ 擦弹检测（grazed）
 * - thrown_sword：右键投掷的魔剑，直线穿透斩杀敌人，撞墙/落地后插在原处化为可捡回的 DroppedWeapon
 * - thrown_weapon：右键投掷的短弓/法杖（空弹也能扔），命中砸晕敌人破防
 */
export class Projectile {
  public alive = true;
  public deflected = false;
  public grazed = false;
  public age = 0;
  private trailTimer = 0;
  private spin = 0;

  constructor(
    public readonly kind: ProjectileKind,
    public fromPlayer: boolean,
    public x: number,
    public y: number,
    public vx: number,
    public vy: number,
    public readonly w: number,
    public readonly h: number,
    public readonly maxLife = 4.0,
    /** 若为 thrown_weapon，记录被扔出的武器种类以便绘制外形 */
    public readonly thrownSlot: WeaponSlot = 'bow'
  ) {}

  public get rect(): Rect {
    return { x: this.x, y: this.y, w: this.w, h: this.h };
  }

  public get centerX(): number {
    return this.x + this.w / 2;
  }

  public get centerY(): number {
    return this.y + this.h / 2;
  }

  public get angle(): number {
    return Math.atan2(this.vy, this.vx);
  }

  public get isDeflectable(): boolean {
    return (
      !this.fromPlayer &&
      (this.kind === 'arrow' || this.kind === 'fireball' || this.kind === 'mega_orb')
    );
  }

  /** 被魔剑弹反：立刻转为友方高速弹幕并沿指定方向精准射出！ */
  public deflect(newAngle: number): void {
    const baseSpeed = Math.hypot(this.vx, this.vy);
    const boosted = Math.max(
      baseSpeed * 1.45,
      this.kind === 'mega_orb' ? 255 : this.kind === 'fireball' ? 235 : 320
    );
    this.fromPlayer = true;
    this.deflected = true;
    this.grazed = true;
    this.age = 0;
    this.vx = Math.cos(newAngle) * boosted;
    this.vy = Math.sin(newAngle) * boosted;
  }

  /** 将飞剑插在落点变成可拾取的魔剑物件 */
  public stickSwordIntoWorld(droppedWeapons: DroppedWeapon[], angle = this.angle): void {
    this.alive = false;
    droppedWeapons.push(
      new DroppedWeapon('sword', this.centerX, this.centerY, 1, angle)
    );
  }

  public update(
    dt: number,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.age += dt;
    this.spin += dt * 18;
    if (this.age >= this.maxLife) {
      if (this.kind === 'thrown_sword') {
        this.stickSwordIntoWorld(droppedWeapons);
      } else {
        this.alive = false;
      }
      return;
    }

    const prevX = this.x;
    const prevY = this.y;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // 投掷的空武器带轻微抛物线重力
    if (this.kind === 'thrown_weapon') {
      this.vy += 180 * dt;
    }

    // 弹道高对比尾迹粒子
    this.trailTimer += dt;
    if (this.trailTimer >= 0.025) {
      this.trailTimer = 0;
      if (this.kind === 'fireball' || this.kind === 'mega_orb') {
        const colors = this.fromPlayer
          ? ['#ffffff', '#72efdd', '#ffd166']
          : this.kind === 'mega_orb'
            ? ['#ffffff', '#ff70a6', '#d000ff', '#ff2a54']
            : ['#fff3b0', '#ffba08', '#ff4d00'];
        particles.burst(this.centerX, this.centerY, 2, colors, 8, 30, -8, 0.12, 0.24, 2);
      } else if (this.kind === 'arrow') {
        const colors = this.fromPlayer ? ['#ffffff', '#72efdd'] : ['#ffccd5', '#ff2a54'];
        particles.burst(this.centerX, this.centerY, 1, colors, 4, 14, 0, 0.1, 0.18, 1);
      } else if (this.kind === 'thrown_sword') {
        particles.burst(this.centerX, this.centerY, 2, ['#ffffff', '#72efdd', '#4cc9f0'], 10, 30, 0, 0.12, 0.22, 2);
      }
    }

    // 撞到实心墙壁/地面
    if (tilemap.overlapsSolid(this.rect)) {
      if (this.kind === 'thrown_sword') {
        // 回退半步插在墙面/地面边缘，保证玩家一定能走到并自动捡回！
        this.x = prevX;
        this.y = prevY;
        this.stickSwordIntoWorld(droppedWeapons, this.angle);
        audio.playClang();
        particles.burst(this.centerX, this.centerY, 8, ['#ffffff', '#72efdd'], 25, 75, 160, 0.14, 0.3, 2);
      } else if (this.kind === 'fireball' || this.kind === 'mega_orb') {
        this.alive = false;
        audio.playSfx('sfx_explosion', 0.35, 1.1);
        particles.spawnFireballExplosion(this.centerX, this.centerY);
      } else {
        this.alive = false;
        particles.burst(this.centerX, this.centerY, 6, ['#ffffff', '#ffd166'], 20, 65, 180, 0.12, 0.26, 2);
      }
    }
  }

  /** 高饱和度渲染（不受慢动作去色滤镜影响，始终醒目！） */
  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    const cx = Math.round(this.centerX - camX);
    const cy = Math.round(this.centerY - camY);

    ctx.save();
    ctx.translate(cx, cy);

    if (this.kind === 'arrow') {
      ctx.rotate(this.angle);
      // 亮红（敌方）/ 亮青（友方/弹反）能量包边，慢动作下超清晰
      ctx.fillStyle = this.fromPlayer ? 'rgba(72, 239, 221, 0.55)' : 'rgba(255, 38, 78, 0.65)';
      ctx.fillRect(-9, -3, 18, 6);
      ctx.drawImage(assets.get('arrow'), -16, -16);
      ctx.fillStyle = this.fromPlayer ? '#72efdd' : '#ff2a54';
      ctx.fillRect(4, -1, 5, 2);
    } else if (this.kind === 'fireball') {
      // 多层高对比像素火球 + 动态火焰帧
      const frame = Math.floor(this.age * 16) % 6;
      ctx.fillStyle = this.fromPlayer ? 'rgba(72, 239, 221, 0.45)' : 'rgba(255, 64, 24, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.drawImage(assets.get('fire'), frame * 16, 0, 16, 16, -8, -10, 16, 16);

      ctx.fillStyle = this.fromPlayer ? '#4cc9f0' : '#ff4d00';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.fillStyle = this.fromPlayer ? '#e0fbfc' : '#fff3b0';
      ctx.fillRect(-2, -2, 4, 4);
    } else if (this.kind === 'mega_orb') {
      // 终极 Boss 扇形 5 连发大魔法球（紫红高对比辉光，弹反后转为耀眼亮青破盾球！）
      const pulse = 9 + Math.sin(this.age * 20) * 1.5;
      ctx.fillStyle = this.fromPlayer ? 'rgba(72, 239, 221, 0.45)' : 'rgba(220, 38, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = this.fromPlayer ? '#4cc9f0' : '#ff2a85';
      ctx.fillRect(-5, -5, 10, 10);
      ctx.fillStyle = this.fromPlayer ? '#72efdd' : '#ff8fab';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-2, -2, 4, 4);
    } else if (this.kind === 'thrown_sword') {
      ctx.rotate(this.angle);
      ctx.fillStyle = 'rgba(72, 239, 221, 0.55)';
      ctx.fillRect(-10, -4, 20, 8);
      ctx.fillStyle = '#72efdd';
      ctx.fillRect(-3, -2, 12, 4);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-2, -1, 10, 1);
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(-5, -4, 2, 8);
      ctx.fillStyle = '#a47148';
      ctx.fillRect(-8, -1, 3, 2);
    } else {
      // 旋转飞出的短弓/法杖（空武器也能砸晕敌人）
      ctx.rotate(this.spin);
      if (this.thrownSlot === 'bow') {
        ctx.strokeStyle = '#72efdd';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 5, -1.3, 1.3);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#d4a373';
        ctx.fillRect(-6, -1, 12, 2);
        ctx.fillStyle = '#ff8800';
        ctx.fillRect(4, -2, 3, 4);
      }
    }

    ctx.restore();
  }
}

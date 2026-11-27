import type { AssetLoader, ImageKey } from '../core/AssetLoader';
import type { AudioManager } from '../core/AudioManager';
import { clamp, type Rect, TILE_SIZE, type WeaponSlot } from '../core/Constants';
import type { ParticleSystem } from '../fx/ParticleSystem';
import type { Tilemap } from '../world/Tilemap';
import { DroppedWeapon } from './Objects';
import type { Player } from './Player';
import { Projectile } from './Projectile';

export type TacticalEnemyKind =
  | 'archer'
  | 'mage'
  | 'shield'
  | 'bat'
  | 'slime'
  | 'snake'
  | 'warlord'
  | 'overlord';

export interface ActiveLaserBeam {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  halfWidth: number;
  grazed: boolean;
}

/** 检测两点之间是否被实心瓦片遮挡，并返回激光射线最终落点 */
function castSightRay(
  tilemap: Tilemap,
  x0: number,
  y0: number,
  angle: number,
  maxDist = 360
): { hitX: number; hitY: number; dist: number } {
  const step = 4;
  const dx = Math.cos(angle) * step;
  const dy = Math.sin(angle) * step;
  let cx = x0;
  let cy = y0;
  for (let d = step; d <= maxDist; d += step) {
    cx += dx;
    cy += dy;
    const col = Math.floor(cx / TILE_SIZE);
    const row = Math.floor(cy / TILE_SIZE);
    if (tilemap.isSolid(col, row)) {
      return { hitX: cx, hitY: cy, dist: d };
    }
  }
  return { hitX: cx, hitY: cy, dist: maxDist };
}

/** 敌人激活视野（进入当前战区附近才瞄准/行动，避免跨半张图放冷枪） */
const AGGRO_RANGE_X = 245;

/**
 * 战术敌人基类（杂兵 1 血一击必杀，关底领主 Boss 为 3 血）
 */
export abstract class TacticalEnemy {
  public alive = true;
  public removing = false;
  public hp: number;
  public readonly maxHp: number;
  public readonly isBoss: boolean;
  public vx = 0;
  public vy = 0;
  public facing: 1 | -1 = -1;
  public onGround = false;

  public stunTimer = 0;
  public launchedTimer = 0;
  public launchStartY = 0;
  public hitFlashTimer = 0;
  protected invulnTimer = 0;

  protected animTime = 0;
  protected deathTimer = 0;
  protected realPulseTime = 0;

  constructor(
    public readonly kind: TacticalEnemyKind,
    public x: number,
    public y: number,
    public readonly w: number,
    public readonly h: number,
    public readonly dropWeapon: WeaponSlot | null,
    public readonly dropAmmo: number,
    maxHp = 1,
    isBoss = false
  ) {
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.isBoss = isBoss;
  }

  public get rect(): Rect {
    return { x: this.x, y: this.y, w: this.w, h: this.h };
  }

  public get centerX(): number {
    return this.x + this.w / 2;
  }

  public get centerY(): number {
    return this.y + this.h / 2;
  }

  public get isStunned(): boolean {
    return this.stunTimer > 0;
  }

  public get isLaunched(): boolean {
    return this.launchedTimer > 0;
  }

  public isShieldBlocking(_sourceX: number): boolean {
    return false;
  }

  /** 是否拥有全向魔能护盾（仅终极 Boss 荆棘魔君生效，需弹反魔法球破盾！） */
  public hasMagicShield(): boolean {
    return false;
  }

  /** 触发魔能破盾 */
  public breakMagicShield(_particles: ParticleSystem, _audio: AudioManager): void {}

  /** 获取当前正在发射的致命激光光束（终极 Boss 专属） */
  public getActiveLaserBeam(): ActiveLaserBeam | null {
    return null;
  }

  /** 召唤小怪请求回调钩子（终极 Boss 半血召唤援军） */
  public consumeSummonRequest(): Array<{ kind: 'archer' | 'shield' | 'slime'; x: number; y: number }> | null {
    return null;
  }

  /** 告知 Boss 当前场上存活的小怪数，杜绝重复叠加召唤 */
  public setActiveMinionCount(_count: number): void {}

  /** 敌人死亡或撞击时是否产生范围自爆（烈焰史莱姆专属！） */
  public consumeExplosionEvent(): { x: number; y: number; radius: number } | null {
    return null;
  }

  public getActiveMeleeHitbox(): Rect | null {
    return null;
  }

  /** 被空手飞踢踹飞（Boss 仅被击退硬直，杂兵/盾兵直接飞出去撞陷阱！） */
  public applyKickLaunch(
    dir: 1 | -1,
    particles: ParticleSystem,
    audio: AudioManager
  ): void {
    if (!this.alive) return;
    if (this.isBoss) {
      this.vx = dir * 130;
      this.stunTimer = Math.max(this.stunTimer, 0.55);
      audio.playHitImpact(true);
      particles.spawnHitSpark(this.centerX, this.centerY, true);
      particles.spawnText('击退!', this.centerX, this.y - 10, '#ffe66d', 0.55);
      return;
    }
    this.launchedTimer = 0.68;
    this.stunTimer = Math.max(this.stunTimer, 0.9);
    this.launchStartY = this.y;
    this.vx = dir * 245;
    this.vy = -125;
    this.onGround = false;
    audio.playHitImpact(true);
    particles.spawnHitSpark(this.centerX, this.centerY, true);
    particles.spawnText('击飞!', this.centerX, this.y - 10, '#ffe66d', 0.6);
  }

  /** 被扔出的空武器砸晕 */
  public applyStun(duration: number, particles: ParticleSystem, audio: AudioManager): void {
    if (!this.alive) return;
    this.stunTimer = Math.max(this.stunTimer, this.isBoss ? duration * 0.65 : duration);
    this.vx = -this.facing * 45;
    audio.playStun();
    particles.burst(
      this.centerX,
      this.y + 2,
      10,
      ['#ffe66d', '#ffffff', '#ffba08'],
      30,
      90,
      120,
      0.16,
      0.32,
      2
    );
    particles.spawnText('眩晕破防!', this.centerX, this.y - 10, '#ffe66d', 0.85);
  }

  /**
   * 承受伤害（杂兵 1 血直接击杀；3 血领主扣血并带短暂闪白）
   * 返回是否被击杀
   */
  public damage(
    amount: number,
    knockVx: number,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[],
    reason = ''
  ): boolean {
    if (!this.alive) return false;
    if (this.isBoss && this.invulnTimer > 0) return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.14;

    if (this.hp > 0) {
      this.invulnTimer = 0.22;
      this.vx = knockVx * 0.45;
      audio.playHitImpact(amount >= 2);
      particles.spawnHitSpark(this.centerX, this.centerY, amount >= 2);
      particles.spawnText(
        reason ? `${reason} -${amount}` : `-${amount}`,
        this.centerX,
        this.y - 10,
        '#ffd166',
        0.7
      );
      return false;
    }

    this.kill(knockVx, particles, audio, droppedWeapons, reason);
    return true;
  }

  /** 直接击杀并掉落武器 */
  public kill(
    knockVx: number,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[],
    reason = ''
  ): void {
    if (!this.alive) return;
    this.hp = 0;
    this.alive = false;
    this.deathTimer = 0;
    this.vx = knockVx;
    this.vy = -95;
    audio.playHitImpact(true);
    audio.playSfx('sfx_explosion', this.isBoss ? 0.6 : 0.34, this.isBoss ? 0.85 : 1.25);

    particles.spawnHitSpark(this.centerX, this.centerY, true);
    particles.burst(
      this.centerX,
      this.centerY,
      this.isBoss ? 28 : 16,
      ['#ff2a54', '#ff9f1c', '#ffffff', '#ffd166'],
      45,
      this.isBoss ? 175 : 145,
      200,
      0.2,
      0.52,
      this.isBoss ? 3 : 2
    );
    if (reason) {
      particles.spawnText(reason, this.centerX, this.y - 10, '#72efdd', 0.85);
    }

    if (this.dropWeapon) {
      droppedWeapons.push(
        new DroppedWeapon(this.dropWeapon, this.centerX, this.y + this.h - 7, this.dropAmmo)
      );
    }
  }

  protected updateCommonPhysics(
    dt: number,
    realDt: number,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[]
  ): boolean {
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - realDt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

    if (!this.alive) {
      this.deathTimer += dt;
      this.vx *= 0.88;
      this.vy = Math.min(280, this.vy + 600 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      this.vx = col.vx;
      this.vy = col.vy;
      if (this.deathTimer >= (this.isBoss ? 1.2 : 0.85)) this.removing = true;
      return false;
    }

    // 掉进岩浆池立刻秒杀！
    if (tilemap.isLavaAtRect(this.rect)) {
      this.kill(0, particles, audio, droppedWeapons, '熔岩吞噬!');
      return false;
    }

    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - dt);

    if (this.launchedTimer > 0) {
      this.launchedTimer = Math.max(0, this.launchedTimer - dt);
      this.vy = Math.min(310, this.vy + 580 * dt);
      this.vx *= 0.985;
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt, true);
      this.x = col.x;
      this.y = col.y;
      this.vx = col.vx;
      this.vy = col.vy;
      this.onGround = col.onGround;

      if (col.onGround && this.y - this.launchStartY > 40) {
        this.kill(0, particles, audio, droppedWeapons, '高台坠杀!');
        return false;
      }
      if (col.hitWall && Math.abs(this.vx) < 10) {
        this.stunTimer = Math.max(this.stunTimer, 1.2);
      }
      return false;
    }

    return true;
  }

  protected renderStunIndicator(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.stunTimer <= 0) return;
    const cx = Math.round(this.centerX - camX);
    const cy = Math.round(this.y - 6 - camY);
    for (let i = 0; i < 3; i++) {
      const a = this.realPulseTime * 7 + (i * Math.PI * 2) / 3;
      const sx = Math.round(cx + Math.cos(a) * 7);
      const sy = Math.round(cy + Math.sin(a) * 2.5);
      ctx.fillStyle = '#ffe66d';
      ctx.fillRect(sx - 1, sy - 1, 2, 2);
    }
  }

  public abstract update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void;

  public renderSightline(_ctx: CanvasRenderingContext2D, _camX: number, _camY: number): void {}

  public abstract render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void;
}

/**
 * 敌人 1：绯红弓箭手 (Archer)
 * 复用素材：soldier_idle / soldier_attack3(9帧拉弓) / soldier_death + arrow.png
 */
export class Archer extends TacticalEnemy {
  private state: 'cooldown' | 'aiming' | 'shoot' = 'cooldown';
  private timer = 0.35;
  private aimAngle = Math.PI;
  private rayEndX = 0;
  private rayEndY = 0;
  private readonly aimDuration = 0.95;

  constructor(x: number, y: number) {
    super('archer', x + 3, y, 10, 16, 'bow', 3, 1, false);
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;

    this.vy = Math.min(260, this.vy + 580 * dt);
    this.vx *= 0.82;
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vy = col.vy;
    this.onGround = col.onGround;

    const dx = player.centerX - this.centerX;
    const dy = player.centerY - this.centerY;

    // 视野范围外保持警戒待机，避免屏幕外放冷箭
    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.state = 'cooldown';
      this.timer = 0.35;
      return;
    }

    this.facing = dx >= 0 ? 1 : -1;

    if (this.state === 'cooldown') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'aiming';
        this.timer = this.aimDuration;
        this.aimAngle = Math.atan2(dy, dx);
        this.animTime = 0;
      }
    } else if (this.state === 'aiming') {
      if (this.timer > this.aimDuration * 0.25) {
        this.aimAngle = Math.atan2(dy, dx);
      }
      const ray = castSightRay(tilemap, this.centerX, this.centerY, this.aimAngle);
      this.rayEndX = ray.hitX;
      this.rayEndY = ray.hitY;

      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'shoot';
        this.timer = 0.22;
        const speed = 195;
        projectiles.push(
          new Projectile(
            'arrow',
            false,
            this.centerX - 6 + Math.cos(this.aimAngle) * 8,
            this.centerY - 3 + Math.sin(this.aimAngle) * 8,
            Math.cos(this.aimAngle) * speed,
            Math.sin(this.aimAngle) * speed,
            12,
            6,
            3.5
          )
        );
        audio.playSfx('sfx_shoot', 0.42, 0.92);
      }
    } else {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'cooldown';
        this.timer = 1.05;
      }
    }
  }

  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.state !== 'aiming' || this.stunTimer > 0) return;

    const locked = this.timer <= this.aimDuration * 0.25;
    const pulse = 0.55 + Math.sin(this.realPulseTime * (locked ? 28 : 12)) * 0.35;
    ctx.save();
    ctx.strokeStyle = locked
      ? `rgba(255, 220, 225, ${pulse})`
      : `rgba(255, 36, 72, ${pulse})`;
    ctx.lineWidth = locked ? 1.8 : 1.1;
    ctx.setLineDash(locked ? [] : [4, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(this.centerX - camX), Math.round(this.centerY - camY));
    ctx.lineTo(Math.round(this.rayEndX - camX), Math.round(this.rayEndY - camY));
    ctx.stroke();
    ctx.restore();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'soldier_idle';
    let frame = Math.floor(this.animTime * 7) % 6;

    if (!this.alive) {
      key = 'soldier_death';
      frame = Math.min(3, Math.floor(this.deathTimer * 8));
    } else if (this.state === 'aiming') {
      key = 'soldier_attack3';
      const p = 1 - this.timer / this.aimDuration;
      frame = clamp(Math.floor(p * 6), 0, 5);
    } else if (this.state === 'shoot') {
      key = 'soldier_attack3';
      frame = 7;
    }

    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);

    if (this.alive) {
      ctx.fillStyle = 'rgba(255, 42, 84, 0.38)';
      ctx.fillRect(footX - 7, footY - 2, 14, 3);
    }

    ctx.save();
    ctx.filter = 'sepia(1) saturate(4.8) hue-rotate(-34deg) brightness(1.06)';
    ctx.translate(footX, footY);
    ctx.scale(this.facing, 1);
    ctx.drawImage(assets.get(key), frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    this.renderStunIndicator(ctx, camX, camY);
  }
}

/**
 * 敌人 2：紫焰火球法师 (Mage)
 * 复用素材：soldier_idle / soldier_attack2 / soldier_death + objects/fire.png
 */
export class Mage extends TacticalEnemy {
  private state: 'cooldown' | 'aiming' | 'cast' = 'cooldown';
  private timer = 0.48;
  private aimAngle = Math.PI;
  private rayEndX = 0;
  private rayEndY = 0;
  private readonly aimDuration = 1.15;

  constructor(x: number, y: number) {
    super('mage', x + 3, y, 10, 16, 'staff', 2, 1, false);
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;

    this.vy = Math.min(260, this.vy + 580 * dt);
    this.vx *= 0.82;
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vy = col.vy;
    this.onGround = col.onGround;

    const dx = player.centerX - this.centerX;
    const dy = player.centerY - this.centerY;

    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.state = 'cooldown';
      this.timer = 0.45;
      return;
    }

    this.facing = dx >= 0 ? 1 : -1;

    if (this.state === 'cooldown') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'aiming';
        this.timer = this.aimDuration;
        this.aimAngle = Math.atan2(dy, dx);
        this.animTime = 0;
      }
    } else if (this.state === 'aiming') {
      if (this.timer > this.aimDuration * 0.28) {
        this.aimAngle = Math.atan2(dy, dx);
      }
      const ray = castSightRay(tilemap, this.centerX, this.centerY - 2, this.aimAngle);
      this.rayEndX = ray.hitX;
      this.rayEndY = ray.hitY;

      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'cast';
        this.timer = 0.25;
        const speed = 124;
        projectiles.push(
          new Projectile(
            'fireball',
            false,
            this.centerX - 5 + Math.cos(this.aimAngle) * 10,
            this.centerY - 7 + Math.sin(this.aimAngle) * 10,
            Math.cos(this.aimAngle) * speed,
            Math.sin(this.aimAngle) * speed,
            10,
            10,
            4.5
          )
        );
        audio.playSfx('sfx_explosion', 0.28, 1.45);
      }
    } else {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'cooldown';
        this.timer = 1.25;
      }
    }
  }

  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.state !== 'aiming' || this.stunTimer > 0) return;

    const locked = this.timer <= this.aimDuration * 0.28;
    const pulse = 0.58 + Math.sin(this.realPulseTime * (locked ? 26 : 10)) * 0.35;
    ctx.save();
    ctx.strokeStyle = locked
      ? `rgba(255, 240, 175, ${pulse})`
      : `rgba(255, 98, 28, ${pulse})`;
    ctx.lineWidth = locked ? 2.2 : 1.4;
    ctx.setLineDash(locked ? [] : [5, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(this.centerX - camX), Math.round(this.centerY - 2 - camY));
    ctx.lineTo(Math.round(this.rayEndX - camX), Math.round(this.rayEndY - camY));
    ctx.stroke();
    ctx.restore();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'soldier_idle';
    let frame = Math.floor(this.animTime * 7) % 6;

    if (!this.alive) {
      key = 'soldier_death';
      frame = Math.min(3, Math.floor(this.deathTimer * 8));
    } else if (this.state === 'aiming') {
      key = 'soldier_attack2';
      frame = 1;
    } else if (this.state === 'cast') {
      key = 'soldier_attack2';
      frame = 3;
    }

    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);

    if (this.alive) {
      ctx.fillStyle = 'rgba(210, 62, 255, 0.38)';
      ctx.fillRect(footX - 8, footY - 2, 16, 3);
    }

    ctx.save();
    ctx.filter = 'sepia(1) saturate(5.0) hue-rotate(255deg) brightness(1.04)';
    ctx.translate(footX, footY);
    ctx.scale(this.facing, 1);
    ctx.drawImage(assets.get(key), frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    if (this.alive) {
      const staffX = footX + this.facing * 7;
      const staffTopY = footY - 20;
      ctx.fillStyle = '#c89b6e';
      ctx.fillRect(staffX, staffTopY + 3, 2, 16);
      const fireFrame = Math.floor(this.realPulseTime * 12) % 6;
      ctx.drawImage(
        assets.get('fire'),
        fireFrame * 16,
        0,
        16,
        16,
        staffX - 7,
        staffTopY - 9,
        16,
        16
      );
    }

    this.renderStunIndicator(ctx, camX, camY);
  }
}

/**
 * 敌人 3：重甲盾兵 (ShieldBearer)
 * 复用素材：orc_idle / orc_walk / orc_attack1 / orc_hurt / orc_death + 正面像素大盾
 */
export class ShieldBearer extends TacticalEnemy {
  private state: 'march' | 'windup' | 'swing' | 'recover' = 'march';
  private timer = 0;
  private turnCooldown = 0;
  private shieldFlashTimer = 0;

  constructor(x: number, y: number) {
    super('shield', x + 1, y, 14, 16, null, 0, 1, false);
    this.facing = -1;
  }

  public override isShieldBlocking(sourceX: number): boolean {
    if (!this.alive || this.stunTimer > 0 || this.launchedTimer > 0) return false;
    const attackFromRight = sourceX >= this.centerX;
    const facingRight = this.facing > 0;
    return attackFromRight === facingRight;
  }

  public triggerShieldClang(): void {
    this.shieldFlashTimer = 0.16;
  }

  public override getActiveMeleeHitbox(): Rect | null {
    if (!this.alive || this.state !== 'swing' || this.stunTimer > 0) return null;
    const p = 1 - this.timer / 0.34;
    if (p < 0.35 || p > 0.78) return null;
    const rw = 18;
    const rx = this.facing > 0 ? this.x + this.w - 2 : this.x - rw + 2;
    return { x: rx, y: this.y - 1, w: rw, h: 16 };
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    _projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;
    if (this.shieldFlashTimer > 0) this.shieldFlashTimer = Math.max(0, this.shieldFlashTimer - realDt);

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;

    const dx = player.centerX - this.centerX;
    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.vx *= 0.85;
      this.vy = Math.min(280, this.vy + 600 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      this.vy = col.vy;
      this.state = 'march';
      return;
    }

    const desiredFacing: 1 | -1 = dx >= 0 ? 1 : -1;

    // 缓慢转身（0.32s），给玩家 Shift 冲刺绕后背刺充足处决窗口
    if (desiredFacing !== this.facing && this.state === 'march') {
      this.turnCooldown += dt;
      if (this.turnCooldown >= 0.32) {
        this.facing = desiredFacing;
        this.turnCooldown = 0;
      }
    } else {
      this.turnCooldown = 0;
    }

    if (this.state === 'march') {
      const dist = Math.abs(dx);
      if (dist <= 20 && Math.abs(player.centerY - this.centerY) < 22 && desiredFacing === this.facing) {
        this.state = 'windup';
        this.timer = 0.38;
        this.vx = 0;
        particles.spawnAlert(this.centerX, this.y - 10);
        audio.playAlert();
      } else {
        const stepSpeed = 40;
        const nextX = this.centerX + this.facing * 14;
        const colAhead = Math.floor(nextX / TILE_SIZE);
        const rowBelow = Math.floor((this.y + this.h + 2) / TILE_SIZE);
        const hasFloor = tilemap.isSolid(colAhead, rowBelow);
        // 避免盾兵自己走入地刺或岩浆（只靠玩家飞踢推进陷阱！）
        const aheadTile = tilemap.getTile(colAhead, rowBelow);
        const safeStep = hasFloor && aheadTile !== 'lava';
        if (safeStep && dist > 16) {
          this.vx = this.facing * stepSpeed;
        } else {
          this.vx = 0;
        }
      }
    } else if (this.state === 'windup') {
      this.vx = 0;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'swing';
        this.timer = 0.34;
        this.animTime = 0;
        this.vx = this.facing * 65;
        audio.playSfx('sfx_sword', 0.5, 0.72);
      }
    } else if (this.state === 'swing') {
      this.vx *= 0.88;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'recover';
        this.timer = 0.45;
      }
    } else {
      this.vx *= 0.82;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'march';
      }
    }

    this.vy = Math.min(280, this.vy + 600 * dt);
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vx = col.vx;
    this.vy = col.vy;
    this.onGround = col.onGround;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'orc_idle';
    let frame = Math.floor(this.animTime * 6) % 6;

    if (!this.alive) {
      key = 'orc_death';
      frame = Math.min(3, Math.floor(this.deathTimer * 8));
    } else if (this.stunTimer > 0) {
      key = 'orc_hurt';
      frame = 1;
    } else if (this.state === 'windup') {
      key = 'orc_attack1';
      frame = 1;
    } else if (this.state === 'swing') {
      key = 'orc_attack1';
      const p = 1 - this.timer / 0.34;
      frame = clamp(Math.floor(p * 6), 0, 5);
    } else if (Math.abs(this.vx) > 6) {
      key = 'orc_walk';
      frame = Math.floor(this.animTime * 9) % 8;
    }

    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);

    if (this.alive) {
      ctx.fillStyle = 'rgba(255, 62, 85, 0.35)';
      ctx.fillRect(footX - 9, footY - 2, 18, 3);
    }

    ctx.save();
    ctx.filter = 'saturate(0.35) contrast(1.25) brightness(0.96)';
    ctx.translate(footX, footY);
    ctx.scale(this.facing, 1);
    ctx.drawImage(assets.get(key), frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    if (this.alive && this.stunTimer <= 0 && this.launchedTimer <= 0) {
      const shieldX = footX + (this.facing > 0 ? 5 : -10);
      const shieldY = footY - 17;
      ctx.fillStyle = this.shieldFlashTimer > 0 ? '#ffffff' : '#ff2a54';
      ctx.fillRect(shieldX, shieldY, 5, 16);
      ctx.fillStyle = this.shieldFlashTimer > 0 ? '#fff3b0' : '#dee2e6';
      ctx.fillRect(shieldX + 1, shieldY + 1, 3, 14);
      ctx.fillStyle = '#6c757d';
      ctx.fillRect(shieldX + 2, shieldY + 3, 1, 10);
    }

    this.renderStunIndicator(ctx, camX, camY);
  }
}

/**
 * 敌人 4：熔核战斧领主 (EmberWarlord — 第 2 关关底 3 血巨型 Boss!)
 * 复用素材：2× 整数倍 orc_* 炽热暗红染色
 * 机制：3 血（弹反火球/法杖命中扣 2 血，普通挥剑/飞剑/箭矢扣 1 血），
 * 蓄力重劈前画出红色近战/波纹预警，重劈挥出一枚可弹反或擦弹的贴地烈焰火球！
 */
export class EmberWarlord extends TacticalEnemy {
  private state: 'chase' | 'windup' | 'slam' | 'recover' = 'chase';
  private timer = 0;
  private waveFired = false;

  constructor(x: number, y: number) {
    // 2x 体型：宽 26 高 32，脚底对齐当前瓦片底面
    super('warlord', x - 4, y + 16 - 32, 26, 32, null, 0, 3, true);
    this.facing = -1;
  }

  public override getActiveMeleeHitbox(): Rect | null {
    if (!this.alive || this.state !== 'slam' || this.stunTimer > 0) return null;
    const p = 1 - this.timer / 0.44;
    if (p < 0.34 || p > 0.78) return null;
    const rw = 34;
    const rx = this.facing > 0 ? this.x + this.w - 4 : this.x - rw + 4;
    return { x: rx, y: this.y + 4, w: rw, h: 28 };
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;

    const dx = player.centerX - this.centerX;
    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.vx *= 0.85;
      this.vy = Math.min(280, this.vy + 600 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      this.vy = col.vy;
      return;
    }

    if (this.state === 'chase') {
      this.facing = dx >= 0 ? 1 : -1;
      const dist = Math.abs(dx);
      if (dist <= 92) {
        this.state = 'windup';
        this.timer = 0.62;
        this.vx = 0;
        particles.spawnAlert(this.centerX, this.y - 12);
        audio.playAlert();
      } else {
        const nextX = this.centerX + this.facing * 20;
        const colAhead = Math.floor(nextX / TILE_SIZE);
        const rowBelow = Math.floor((this.y + this.h + 2) / TILE_SIZE);
        if (tilemap.isSolid(colAhead, rowBelow)) {
          this.vx = this.facing * 46;
        } else {
          this.vx = 0;
        }
      }
    } else if (this.state === 'windup') {
      this.vx = -this.facing * 12;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'slam';
        this.timer = 0.44;
        this.animTime = 0;
        this.waveFired = false;
        this.vx = this.facing * 95;
        audio.playSfx('sfx_sword', 0.62, 0.58);
      }
    } else if (this.state === 'slam') {
      this.vx *= 0.9;
      this.timer -= dt;
      const p = 1 - this.timer / 0.44;
      // 战斧砸地释放一枚高速贴地烈焰火球（玩家可左键精准弹反砸回领主扣 2 血！）
      if (!this.waveFired && p >= 0.45) {
        this.waveFired = true;
        audio.playSfx('sfx_explosion', 0.42, 0.95);
        projectiles.push(
          new Projectile(
            'fireball',
            false,
            this.centerX + this.facing * 18 - 5,
            this.y + this.h - 13,
            this.facing * 155,
            0,
            10,
            10,
            3.5
          )
        );
      }
      if (this.timer <= 0) {
        this.state = 'recover';
        this.timer = 0.72;
      }
    } else {
      this.vx *= 0.84;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'chase';
      }
    }

    this.vy = Math.min(280, this.vy + 600 * dt);
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vx = col.vx;
    this.vy = col.vy;
    this.onGround = col.onGround;
  }

  /** 蓄力重劈前绘制清晰的红橙警戒区域线 */
  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.state !== 'windup' || this.stunTimer > 0) return;
    const pulse = 0.5 + Math.sin(this.realPulseTime * 22) * 0.4;
    const sy = Math.round(this.y + this.h - 8 - camY);
    const sx = Math.round(this.centerX + this.facing * 12 - camX);
    const ex = Math.round(this.centerX + this.facing * 160 - camX);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 84, 24, ${pulse})`;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, sy);
    ctx.stroke();
    ctx.restore();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'orc_idle';
    let frame = Math.floor(this.animTime * 6) % 6;

    if (!this.alive) {
      key = 'orc_death';
      frame = Math.min(3, Math.floor(this.deathTimer * 6));
    } else if (this.stunTimer > 0) {
      key = 'orc_hurt';
      frame = 1;
    } else if (this.state === 'windup') {
      key = 'orc_attack2';
      frame = 1;
    } else if (this.state === 'slam') {
      key = 'orc_attack2';
      const p = 1 - this.timer / 0.44;
      frame = clamp(Math.floor(p * 6), 0, 5);
    } else if (Math.abs(this.vx) > 6) {
      key = 'orc_walk';
      frame = Math.floor(this.animTime * 8) % 8;
    }

    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);

    if (this.alive) {
      ctx.fillStyle =
        this.state === 'windup' ? 'rgba(255, 72, 32, 0.5)' : 'rgba(255, 42, 84, 0.35)';
      ctx.fillRect(footX - 16, footY - 3, 32, 4);
    }

    ctx.save();
    ctx.filter =
      this.hitFlashTimer > 0
        ? 'brightness(2.8)'
        : 'sepia(0.85) saturate(3.8) hue-rotate(-26deg) brightness(1.02)';
    ctx.translate(footX, footY);
    ctx.scale(this.facing * 2, 2);
    ctx.drawImage(assets.get(key), frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    // 头顶清晰 3 格像素血条（区别于 1 血杂兵）
    if (this.alive) {
      const segW = 8;
      const gap = 2;
      const totalW = this.maxHp * segW + (this.maxHp - 1) * gap;
      const bx = Math.round(footX - totalW / 2);
      const by = Math.round(this.y - 9 - camY);
      ctx.fillStyle = '#0e0a16';
      ctx.fillRect(bx - 2, by - 2, totalW + 4, 6);
      for (let i = 0; i < this.maxHp; i++) {
        ctx.fillStyle = i < this.hp ? '#ff2a54' : '#332438';
        ctx.fillRect(bx + i * (segW + gap), by, segW, 3);
      }
    }

    this.renderStunIndicator(ctx, camX, camY);
  }
}

type OverlordState =
  | 'hover'
  | 'orb_windup'
  | 'laser_aim'
  | 'laser_fire'
  | 'summon'
  | 'vulnerable'
  | 'recover';

/**
 * 终极 Boss：荆棘魔君 (ThornOverlord — 第 4 关关底 5 血大 Boss!)
 * 复用素材：2× 整数倍 soldier_* 深紫暗金威严染色 + 像素魔君法杖 + 旋转魔能护盾光环
 * 核心机制：
 *   1. 全向紫红魔能护盾（免疫直接挥砍/箭矢，必须弹反其大魔法球或法杖火球轰碎护盾！）
 *   2. 招式 A · 扇形 5 连发大魔法球（弹反破盾 + 擦弹刷新冲刺）
 *   3. 招式 B · 全屏猩红激光预警 + 毁灭光束（无法弹反，需 Shift 无敌冲刺穿光束或走位躲避）
 *   4. 招式 C · 半血召唤援军（召唤 1 名弓箭手 + 1 名重甲盾兵，提供短弓弹药与肉盾战术资源）
 */
export class ThornOverlord extends TacticalEnemy {
  public readonly displayName = 'THORN OVERLORD · 荆棘魔君';
  public magicShieldActive = true;

  private aiState: OverlordState = 'hover';
  private timer = 0.6;
  private cycleStep = 0;
  private damageTakenDuringVulnerable = 0;
  private summonWavesUsed = 0;
  private activeMinionsCount = 0;
  private pendingSummons: Array<{ kind: 'archer' | 'shield' | 'slime'; x: number; y: number }> | null = null;

  // 悬浮巡航锚点（左右交替漂浮，保持王座厅空间感）
  private readonly homePoints: Array<{ x: number; y: number }>;
  private targetPointIdx = 0;

  // 全屏激光瞄准与光束
  private laserAngle = Math.PI;
  private laserEndX = 0;
  private laserEndY = 0;
  private laserBeam: ActiveLaserBeam | null = null;
  private readonly laserAimDuration = 1.05;
  private shieldFlashTimer = 0;

  constructor(x: number, y: number) {
    // 2x 巨型体型：宽 22 高 32，稳立或悬浮于王座大厅
    super('overlord', x - 3, y + 16 - 32, 22, 32, null, 0, 5, true);
    this.facing = -1;
    this.homePoints = [
      { x: 19 * TILE_SIZE, y: 5.5 * TILE_SIZE }, // 右中上空
      { x: 12 * TILE_SIZE, y: 4.5 * TILE_SIZE }, // 正中王座上空
      { x: 6 * TILE_SIZE, y: 5.5 * TILE_SIZE },  // 左中上空
    ];
  }

  public override hasMagicShield(): boolean {
    return this.alive && this.magicShieldActive && this.aiState !== 'vulnerable';
  }

  public triggerMagicShieldClang(): void {
    this.shieldFlashTimer = 0.16;
  }

  /** 弹反大魔法球或法杖火球命中：轰碎紫红魔能护盾并跌落进入 3.2s 破防爆发窗口！ */
  public override breakMagicShield(particles: ParticleSystem, audio: AudioManager): void {
    if (!this.magicShieldActive) return;
    this.magicShieldActive = false;
    this.aiState = 'vulnerable';
    this.timer = 3.2;
    this.damageTakenDuringVulnerable = 0;
    this.laserBeam = null;
    this.stunTimer = 3.2;
    // 赋予 0.45s 破盾保护帧，彻底解决同一波 5 连发中同时弹反多颗球造成伤害飘忽 1血/2血 的 Bug！
    this.invulnTimer = 0.45;
    this.vx = 0;
    this.vy = 60;

    audio.playDeflect();
    audio.playSfx('sfx_explosion', 0.55, 0.9);
    particles.burst(
      this.centerX,
      this.centerY,
      26,
      ['#ffffff', '#d000ff', '#ff2a85', '#72efdd'],
      55,
      175,
      160,
      0.24,
      0.58,
      3
    );
    particles.spawnText('护盾破碎! 速攻!', this.centerX, this.y - 14, '#72efdd', 1.15);
  }

  public override damage(
    amount: number,
    knockVx: number,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[],
    reason = ''
  ): boolean {
    const killed = super.damage(amount, knockVx, particles, audio, droppedWeapons, reason);
    if (!killed && this.aiState === 'vulnerable') {
      this.damageTakenDuringVulnerable += amount;
      // 瘫痪破防期间打掉 1 滴血即立刻起身重塑护盾，形成严谨的 3 阶段 Boss 战节奏
      if (this.damageTakenDuringVulnerable >= 1 && this.hp > 0) {
        this.reformShield(particles, audio);
      }
    }
    return killed;
  }

  private reformShield(particles: ParticleSystem, audio: AudioManager): void {
    this.magicShieldActive = true;
    this.stunTimer = 0;
    this.aiState = 'recover';
    this.timer = 0.65;
    this.targetPointIdx = (this.targetPointIdx + 1) % this.homePoints.length;
    audio.playSfx('sfx_powerup', 0.45, 0.82);
    particles.burst(
      this.centerX,
      this.centerY,
      16,
      ['#d000ff', '#ff2a85', '#ffffff'],
      40,
      120,
      40,
      0.2,
      0.42,
      2
    );
    particles.spawnText('护盾重塑!', this.centerX, this.y - 12, '#ff8fab', 0.85);
  }

  public override getActiveLaserBeam(): ActiveLaserBeam | null {
    return this.alive ? this.laserBeam : null;
  }

  public override consumeSummonRequest(): Array<{ kind: 'archer' | 'shield' | 'slime'; x: number; y: number }> | null {
    const req = this.pendingSummons;
    this.pendingSummons = null;
    return req;
  }

  public override setActiveMinionCount(count: number): void {
    this.activeMinionsCount = count;
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    projectiles: Projectile[],
    _droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;
    if (this.shieldFlashTimer > 0) {
      this.shieldFlashTimer = Math.max(0, this.shieldFlashTimer - realDt);
    }

    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - realDt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

    if (!this.alive) {
      this.laserBeam = null;
      this.deathTimer += dt;
      this.vx *= 0.88;
      this.vy = Math.min(280, this.vy + 520 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      if (this.deathTimer >= 1.8) this.removing = true;
      return;
    }

    if (!player.alive) {
      this.laserBeam = null;
      return;
    }

    const dx = player.centerX - this.centerX;
    const dy = player.centerY - this.centerY;
    this.facing = dx >= 0 ? 1 : -1;

    // 破防虚弱态：落到地面供玩家贴身狂砍
    if (this.aiState === 'vulnerable') {
      this.laserBeam = null;
      this.stunTimer = Math.max(0, this.stunTimer - dt);
      this.vx *= 0.86;
      this.vy = Math.min(260, this.vy + 580 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      this.vy = col.vy;

      this.timer -= dt;
      if (this.timer <= 0) {
        this.reformShield(particles, audio);
      }
      return;
    }

    // 悬浮移动至当前王座锚点（带优雅漂浮正弦波）
    const anchor = this.homePoints[this.targetPointIdx];
    const desiredX = anchor.x;
    const desiredY = anchor.y + Math.sin(this.animTime * 2.5) * 6;
    const moveFactor = this.aiState === 'laser_aim' || this.aiState === 'laser_fire' ? 1.0 : 4.2;
    this.x += (desiredX - this.x) * Math.min(1, dt * moveFactor);
    this.y += (desiredY - this.y) * Math.min(1, dt * moveFactor);

    if (this.aiState === 'hover' || this.aiState === 'recover') {
      this.laserBeam = null;
      this.timer -= dt;
      if (this.timer <= 0) {
        // 仅当场上无存活援军时才召唤下一波（彻底修复 3 血时重复召唤 4 只重叠小怪的 Bug！）
        const canSummonWave1 = this.hp <= 3 && this.summonWavesUsed === 0 && this.activeMinionsCount === 0;
        const canSummonWave2 = this.hp <= 1 && this.summonWavesUsed === 1 && this.activeMinionsCount === 0;
        if (canSummonWave1 || canSummonWave2) {
          this.aiState = 'summon';
          this.timer = 0.72;
          this.summonWavesUsed++;
          particles.spawnAlert(this.centerX, this.y - 14);
          audio.playAlert();
        } else {
          this.cycleStep++;
          if (this.cycleStep % 2 === 1) {
            this.aiState = 'orb_windup';
            this.timer = 0.62;
            particles.spawnAlert(this.centerX, this.y - 14);
            audio.playAlert();
          } else {
            this.aiState = 'laser_aim';
            this.timer = this.laserAimDuration;
            this.laserAngle = Math.atan2(dy, dx);
            particles.spawnAlert(this.centerX, this.y - 14);
            audio.playAlert();
          }
        }
      }
    } else if (this.aiState === 'orb_windup') {
      if (Math.random() < 0.35) {
        particles.burst(
          this.centerX,
          this.centerY,
          1,
          ['#d000ff', '#ff2a85', '#ffffff'],
          12,
          38,
          0,
          0.12,
          0.22,
          2
        );
      }
      this.timer -= dt;
      if (this.timer <= 0) {
        const baseAngle = Math.atan2(dy, dx);
        // 适当拉大扇形角度与初始半径，避免 5 颗球出生时挤成一团被同时弹反叠伤
        const spread = 0.28;
        const speed = 114;
        for (let i = -2; i <= 2; i++) {
          const a = baseAngle + i * spread;
          projectiles.push(
            new Projectile(
              'mega_orb',
              false,
              this.centerX - 6 + Math.cos(a) * 22,
              this.centerY - 6 + Math.sin(a) * 22,
              Math.cos(a) * speed,
              Math.sin(a) * speed,
              12,
              12,
              5.0
            )
          );
        }
        audio.playSfx('sfx_explosion', 0.44, 1.15);
        this.targetPointIdx = (this.targetPointIdx + 1) % this.homePoints.length;
        this.aiState = 'hover';
        this.timer = 1.15;
      }
    } else if (this.aiState === 'laser_aim') {
      if (this.timer > this.laserAimDuration * 0.28) {
        this.laserAngle = Math.atan2(dy, dx);
      }
      const ray = castSightRay(tilemap, this.centerX, this.centerY - 2, this.laserAngle, 480);
      this.laserEndX = ray.hitX;
      this.laserEndY = ray.hitY;

      this.timer -= dt;
      if (this.timer <= 0) {
        this.aiState = 'laser_fire';
        this.timer = 0.24;
        this.laserBeam = {
          x0: this.centerX,
          y0: this.centerY - 2,
          x1: this.laserEndX,
          y1: this.laserEndY,
          halfWidth: 5.5,
          grazed: false,
        };
        audio.playSfx('sfx_explosion', 0.58, 0.72);
      }
    } else if (this.aiState === 'laser_fire') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.laserBeam = null;
        this.targetPointIdx = (this.targetPointIdx + 1) % this.homePoints.length;
        this.aiState = 'hover';
        this.timer = 1.05;
      }
    } else if (this.aiState === 'summon') {
      this.timer -= dt;
      if (this.timer <= 0) {
        // 第 1 波（左弓手 + 右盾兵），第 2 波（右弓手 + 左自爆史莱姆），位置严格分离永不重合！
        if (this.summonWavesUsed === 1) {
          this.pendingSummons = [
            { kind: 'archer', x: 5 * TILE_SIZE, y: 6 * TILE_SIZE },
            { kind: 'shield', x: 18 * TILE_SIZE, y: 10 * TILE_SIZE },
          ];
        } else {
          this.pendingSummons = [
            { kind: 'archer', x: 20 * TILE_SIZE, y: 6 * TILE_SIZE },
            { kind: 'slime', x: 8 * TILE_SIZE, y: 10 * TILE_SIZE },
          ];
        }
        audio.playSfx('sfx_powerup', 0.5, 0.75);
        particles.spawnText('天雷召唤援军!', this.centerX, this.y - 14, '#e0aaff', 1.0);
        this.aiState = 'hover';
        this.timer = 1.15;
      }
    }
  }

  /** 渲染全屏猩红激光预警线 & 毁灭白芯红激光光束 */
  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive) return;

    if (this.aiState === 'laser_aim') {
      const locked = this.timer <= this.laserAimDuration * 0.28;
      const pulse = 0.6 + Math.sin(this.realPulseTime * (locked ? 32 : 14)) * 0.35;
      const sx = Math.round(this.centerX - camX);
      const sy = Math.round(this.centerY - 2 - camY);
      const ex = Math.round(this.laserEndX - camX);
      const ey = Math.round(this.laserEndY - camY);

      ctx.save();
      ctx.strokeStyle = locked
        ? `rgba(255, 235, 240, ${pulse})`
        : `rgba(255, 26, 75, ${pulse})`;
      ctx.lineWidth = locked ? 3.2 : 1.6;
      ctx.setLineDash(locked ? [] : [6, 4]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    } else if (this.aiState === 'laser_fire' && this.laserBeam) {
      const sx = Math.round(this.laserBeam.x0 - camX);
      const sy = Math.round(this.laserBeam.y0 - camY);
      const ex = Math.round(this.laserBeam.x1 - camX);
      const ey = Math.round(this.laserBeam.y1 - camY);

      ctx.save();
      // 外层炽红光晕
      ctx.strokeStyle = 'rgba(255, 30, 86, 0.55)';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // 中层猩红主光束
      ctx.strokeStyle = '#ff2a54';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // 核心耀眼白芯
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'soldier_idle';
    let frame = Math.floor(this.animTime * 6) % 6;

    if (!this.alive) {
      key = 'soldier_death';
      frame = Math.min(3, Math.floor(this.deathTimer * 5));
    } else if (this.aiState === 'vulnerable') {
      key = 'soldier_hurt';
      frame = 1;
    } else if (
      this.aiState === 'orb_windup' ||
      this.aiState === 'laser_aim' ||
      this.aiState === 'laser_fire' ||
      this.aiState === 'summon'
    ) {
      key = 'soldier_attack2';
      frame = this.aiState === 'laser_fire' ? 3 : 1;
    }

    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);
    const centerY = footY - 16;

    // 脚下暗紫魔君光阵
    if (this.alive) {
      ctx.fillStyle =
        this.aiState === 'vulnerable' ? 'rgba(114, 239, 221, 0.35)' : 'rgba(210, 42, 255, 0.38)';
      ctx.fillRect(footX - 15, footY - 2, 30, 3);
    }

    // 2× 巨型深紫暗金荆棘魔君本体
    ctx.save();
    ctx.filter =
      this.hitFlashTimer > 0
        ? 'brightness(3.0)'
        : this.aiState === 'vulnerable'
          ? 'sepia(0.5) saturate(2.0) hue-rotate(155deg) brightness(1.08)'
          : 'sepia(1) saturate(4.2) hue-rotate(250deg) brightness(1.02)';
    ctx.translate(footX, footY);
    ctx.scale(this.facing * 2, 2);
    ctx.drawImage(assets.get(key), frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    // 巨型像素暗金法杖
    if (this.alive) {
      const sx = footX + this.facing * 13;
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(sx, centerY - 14, 2, 26);
      ctx.fillStyle = '#ff2a85';
      ctx.fillRect(sx - 2, centerY - 19, 6, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sx - 1, centerY - 18, 4, 4);
    }

    // 全向紫红魔能护盾光环（存在时清晰提示必须弹反魔法球破盾！）
    if (this.alive && this.hasMagicShield()) {
      const pulse = 0.65 + Math.sin(this.realPulseTime * 8) * 0.25;
      ctx.save();
      ctx.strokeStyle =
        this.shieldFlashTimer > 0
          ? '#ffffff'
          : `rgba(224, 64, 251, ${pulse})`;
      ctx.lineWidth = this.shieldFlashTimer > 0 ? 2.8 : 1.8;
      ctx.beginPath();
      ctx.arc(footX, centerY, 21, 0, Math.PI * 2);
      ctx.stroke();

      // 3 颗绕身旋转的紫金护盾符文节点
      for (let i = 0; i < 3; i++) {
        const a = this.realPulseTime * 3.2 + (i * Math.PI * 2) / 3;
        const rx = Math.round(footX + Math.cos(a) * 21);
        const ry = Math.round(centerY + Math.sin(a) * 21);
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(rx - 2, ry - 2, 4, 4);
      }
      ctx.restore();
    }

    this.renderStunIndicator(ctx, camX, camY);
  }
}


/**
 * 敌人 5：暗影俯冲蝙蝠 (DiveBat — 复用 bat.png)
 * 行为：平时倒挂天花板休眠 → 玩家进入视野 `!` 惊醒并拉出紫红俯冲预警线 → 高速斜扑突刺！
 */
export class DiveBat extends TacticalEnemy {
  private state: 'sleep' | 'aim' | 'dive' | 'recover' = 'sleep';
  private timer = 0;
  private diveAngle = Math.PI / 2;
  private rayEndX = 0;
  private rayEndY = 0;

  constructor(x: number, y: number) {
    super('bat', x, y, 14, 12, null, 0, 1, false);
  }

  public override getActiveMeleeHitbox(): Rect | null {
    if (!this.alive || this.state !== 'dive' || this.stunTimer > 0) return null;
    return this.rect;
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    _projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;
    if (this.stunTimer > 0 || !player.alive) {
      this.vx *= 0.85;
      this.vy *= 0.85;
      return;
    }

    const dx = player.centerX - this.centerX;
    const dy = player.centerY - this.centerY;
    const dist = Math.hypot(dx, dy);

    if (this.state === 'sleep') {
      if (dist < 165) {
        this.state = 'aim';
        this.timer = 0.65;
        this.diveAngle = Math.atan2(dy, dx);
        particles.spawnAlert(this.centerX, this.y - 6);
        audio.playAlert();
      }
      return;
    }

    if (this.state === 'aim') {
      this.facing = dx >= 0 ? 1 : -1;
      if (this.timer > 0.18) {
        this.diveAngle = Math.atan2(dy, dx);
      }
      const ray = castSightRay(tilemap, this.centerX, this.centerY, this.diveAngle, 180);
      this.rayEndX = ray.hitX;
      this.rayEndY = ray.hitY;
      this.vx *= 0.82;
      this.vy *= 0.82;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'dive';
        this.timer = 0.55;
        this.vx = Math.cos(this.diveAngle) * 185;
        this.vy = Math.sin(this.diveAngle) * 185;
        audio.playThrow();
      }
    } else if (this.state === 'dive') {
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt, true);
      this.x = col.x;
      this.y = col.y;
      this.timer -= dt;
      if (col.hitWall || col.onGround || col.hitCeiling || this.timer <= 0) {
        this.state = 'recover';
        this.timer = 0.72;
        this.vx *= 0.25;
        this.vy = -42;
      }
    } else {
      // 拉升回悬空高度准备下一轮俯冲
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt, true);
      this.x = col.x;
      this.y = col.y;
      this.vx *= 0.9;
      this.vy *= 0.94;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'aim';
        this.timer = 0.65;
      }
    }
  }

  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.state !== 'aim' || this.stunTimer > 0) return;
    const pulse = 0.5 + Math.sin(this.realPulseTime * 18) * 0.35;
    ctx.save();
    ctx.strokeStyle = `rgba(210, 62, 255, ${pulse})`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(this.centerX - camX), Math.round(this.centerY - camY));
    ctx.lineTo(Math.round(this.rayEndX - camX), Math.round(this.rayEndY - camY));
    ctx.stroke();
    ctx.restore();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    const img = assets.get('bat');
    const sleeping = this.state === 'sleep' && this.alive;
    const sx = sleeping ? 0 : (Math.floor(this.animTime * 14) % 4) * 32;
    const sy = sleeping ? 0 : 32;
    const dx = Math.round(this.centerX - 16 - camX);
    const dy = Math.round(this.centerY - 16 - camY);

    ctx.save();
    ctx.filter =
      this.state === 'dive'
        ? 'sepia(1) saturate(5) hue-rotate(-30deg) brightness(1.15)'
        : 'sepia(0.8) saturate(3.5) hue-rotate(245deg) brightness(1.08)';
    if (!sleeping && this.facing < 0) {
      ctx.translate(dx + 32, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(img, sx, sy, 32, 32, 0, 0, 32, 32);
    } else {
      ctx.drawImage(img, sx, sy, 32, 32, dx, dy, 32, 32);
    }
    ctx.restore();

    this.renderStunIndicator(ctx, camX, camY);
  }
}

/**
 * 敌人 6：自爆烈焰史莱姆 (ExplosiveSlime — 复用 slime_red.png)
 * 行为：弹性跳步追击，死亡或被踹飞撞墙/撞敌时触发 42px 烈焰范围大爆炸（可当活体炸弹踹向盾兵！）
 */
export class ExplosiveSlime extends TacticalEnemy {
  private hopTimer = 0.6;
  private pendingExplosion: { x: number; y: number; radius: number } | null = null;

  constructor(x: number, y: number) {
    super('slime', x + 1, y + 4, 14, 12, null, 0, 1, false);
  }

  public override consumeExplosionEvent(): { x: number; y: number; radius: number } | null {
    const ev = this.pendingExplosion;
    this.pendingExplosion = null;
    return ev;
  }

  public override kill(
    knockVx: number,
    particles: ParticleSystem,
    audio: AudioManager,
    droppedWeapons: DroppedWeapon[],
    reason = ''
  ): void {
    const wasAlive = this.alive;
    super.kill(knockVx, particles, audio, droppedWeapons, reason);
    if (wasAlive) {
      this.pendingExplosion = { x: this.centerX, y: this.centerY, radius: 42 };
    }
  }

  public override getActiveMeleeHitbox(): Rect | null {
    if (!this.alive || this.stunTimer > 0 || this.launchedTimer > 0) return null;
    return { x: this.x + 2, y: this.y + 2, w: this.w - 4, h: this.h - 2 };
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    _projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    const wasLaunched = this.isLaunched;
    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;
    // 被踹飞落地时立刻自爆清场！
    if (wasLaunched && !this.isLaunched && this.alive) {
      this.kill(0, particles, audio, droppedWeapons, '活体自爆!');
      return;
    }

    const dx = player.centerX - this.centerX;
    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.vx *= 0.85;
    } else {
      this.facing = dx >= 0 ? 1 : -1;
      this.hopTimer -= dt;
      if (this.onGround && this.hopTimer <= 0) {
        this.vy = -155;
        this.vx = this.facing * 72;
        this.onGround = false;
        this.hopTimer = 0.85;
      } else if (this.onGround) {
        this.vx *= 0.82;
      }
    }

    this.vy = Math.min(260, this.vy + 540 * dt);
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vx = col.vx;
    this.vy = col.vy;
    this.onGround = col.onGround;
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    const img = assets.get('slime_red');
    const row = !this.alive || this.stunTimer > 0 ? 1 : 0;
    const frame = row === 1 ? 0 : Math.floor(this.animTime * 9) % 5;
    const dx = Math.round(this.x - 1 - camX);
    const dy = Math.round(this.y - 4 - camY);

    if (this.alive) {
      const pulse = 0.35 + Math.sin(this.realPulseTime * 12) * 0.25;
      ctx.fillStyle = `rgba(255, 84, 0, ${pulse})`;
      ctx.beginPath();
      ctx.arc(Math.round(this.centerX - camX), Math.round(this.centerY - camY), 9, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    if (this.facing > 0) {
      ctx.translate(dx + 16, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(img, frame * 16, row * 16, 16, 16, 0, 0, 16, 16);
    } else {
      ctx.drawImage(img, frame * 16, row * 16, 16, 16, dx, dy, 16, 16);
    }
    ctx.restore();

    this.renderStunIndicator(ctx, camX, camY);
  }
}

/**
 * 敌人 7：猩红疾行毒蛇 (VenomSnake — 复用 snake.png)
 * 行为：贴地疾行逼近，进入扑咬距离时短暂盘身预警 (`!`)，随后高速水平突刺扑咬！
 */
export class VenomSnake extends TacticalEnemy {
  private state: 'slither' | 'coil' | 'lunge' | 'recover' = 'slither';
  private timer = 0;

  constructor(x: number, y: number) {
    super('snake', x, y + 4, 16, 12, null, 0, 1, false);
  }

  public override getActiveMeleeHitbox(): Rect | null {
    if (!this.alive || this.state !== 'lunge' || this.stunTimer > 0) return null;
    return this.rect;
  }

  public update(
    dt: number,
    realDt: number,
    player: Player,
    tilemap: Tilemap,
    particles: ParticleSystem,
    audio: AudioManager,
    _projectiles: Projectile[],
    droppedWeapons: DroppedWeapon[]
  ): void {
    this.realPulseTime += realDt;
    this.animTime += dt;

    if (!this.updateCommonPhysics(dt, realDt, tilemap, particles, audio, droppedWeapons)) return;

    const dx = player.centerX - this.centerX;
    if (this.stunTimer > 0 || !player.alive || Math.abs(dx) > AGGRO_RANGE_X) {
      this.vx *= 0.85;
      this.vy = Math.min(260, this.vy + 560 * dt);
      const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
      this.x = col.x;
      this.y = col.y;
      this.vy = col.vy;
      this.onGround = col.onGround;
      return;
    }

    if (this.state === 'slither') {
      this.facing = dx >= 0 ? 1 : -1;
      const dist = Math.abs(dx);
      if (dist < 72 && Math.abs(player.centerY - this.centerY) < 22) {
        this.state = 'coil';
        this.timer = 0.42;
        this.vx = 0;
        particles.spawnAlert(this.centerX, this.y - 8);
        audio.playAlert();
      } else {
        const nextCol = Math.floor((this.centerX + this.facing * 12) / TILE_SIZE);
        const belowRow = Math.floor((this.y + this.h + 2) / TILE_SIZE);
        this.vx = tilemap.isSolid(nextCol, belowRow) ? this.facing * 56 : 0;
      }
    } else if (this.state === 'coil') {
      this.vx = 0;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'lunge';
        this.timer = 0.3;
        this.vx = this.facing * 205;
        this.vy = -55;
        audio.playThrow();
      }
    } else if (this.state === 'lunge') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'recover';
        this.timer = 0.55;
        this.vx *= 0.3;
      }
    } else {
      this.vx *= 0.85;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.state = 'slither';
      }
    }

    this.vy = Math.min(260, this.vy + 560 * dt);
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, dt);
    this.x = col.x;
    this.y = col.y;
    this.vx = col.vx;
    this.vy = col.vy;
    this.onGround = col.onGround;
  }

  public override renderSightline(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    if (!this.alive || this.state !== 'coil' || this.stunTimer > 0) return;
    const sy = Math.round(this.centerY - camY);
    const sx = Math.round(this.centerX - camX);
    const ex = Math.round(this.centerX + this.facing * 72 - camX);
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 42, 84, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, sy);
    ctx.stroke();
    ctx.restore();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    const img = assets.get('snake');
    // snake.png 128x32 = 4 帧 * 32x32，默认朝左
    const frame = this.state === 'lunge' ? 3 : Math.floor(this.animTime * 11) % 4;
    const dx = Math.round(this.centerX - 16 - camX);
    const dy = Math.round(this.y + this.h - 32 - camY);

    ctx.save();
    if (this.facing > 0) {
      ctx.translate(dx + 32, dy);
      ctx.scale(-1, 1);
      ctx.drawImage(img, frame * 32, 0, 32, 32, 0, 0, 32, 32);
    } else {
      ctx.drawImage(img, frame * 32, 0, 32, 32, dx, dy, 32, 32);
    }
    ctx.restore();

    this.renderStunIndicator(ctx, camX, camY);
  }
}
import type { AssetLoader, ImageKey } from '../core/AssetLoader';
import type { AudioManager } from '../core/AudioManager';
import { clamp, expandRect, PLAYER_CFG, type Rect, type WeaponSlot } from '../core/Constants';
import type { Input } from '../core/Input';
import type { ParticleSystem } from '../fx/ParticleSystem';
import type { Tilemap } from '../world/Tilemap';
import { Projectile } from './Projectile';

export type PlayerAnimState =
  | 'idle'
  | 'walk'
  | 'jump'
  | 'fall'
  | 'slash'
  | 'kick'
  | 'bow'
  | 'throw'
  | 'dash'
  | 'death';

export interface ActiveSlash {
  centerX: number;
  centerY: number;
  angle: number;
  reach: number;
  deflectRadius: number;
  attackId: number;
}

export interface ActiveKick {
  rect: Rect;
  dir: 1 | -1;
  attackId: number;
}

/**
 * 骑士主角控制器（方案 A · 全统一输入驱动时间版）
 * - 地面与空中完全统一：松开所有动作键时，连同主角自身重力与抛物线一起进入 0.04× 凌空凝固
 * - 按住 A/D、Space/W、S（原地/空中原轨迹放流时间）或执行攻击/飞踢/扔剑/冲刺时，立刻 1.0× 同步推进
 * - 魔剑左键 360° 挥砍+弹反；右键/Q 扔剑进空手；空手左键飞踢；Shift 无敌冲刺与擦弹刷新
 */
export class Player {
  public x: number;
  public y: number;
  public vx = 0;
  public vy = 0;
  public readonly w = PLAYER_CFG.WIDTH;
  public readonly h = PLAYER_CFG.HEIGHT;
  public facing: 1 | -1 = 1;
  public onGround = false;
  public alive = true;

  // 武器库状态
  public activeSlot: WeaponSlot = 'sword';
  public hasSword = true;
  public hasBow = false;
  public bowAmmo = 0;
  public hasStaff = false;
  public staffAmmo = 0;

  /** 当前是否由玩家输入驱动时间流动 (1.0x) */
  public isDrivingTime = false;
  /** 鼠标瞄准角度（弧度，即使定格在半空也可 60fps 丝滑瞄准） */
  public aimAngle = 0;

  // 跳跃手感计时器
  private coyoteTimer = 0;
  private airJumpsLeft: number = PLAYER_CFG.MAX_AIR_JUMPS;
  private runDustTimer = 0;
  private landSquashTimer = 0;
  private dropThroughTimer = 0;
  /** 踩弹簧垫后短时间内自动驱动时间，确保弹射起飞顺滑 */
  private bounceMomentumTimer = 0;

  // 攻击 / 飞踢 / 射击 / 扔武器状态
  private slashTimer = 0;
  private slashCooldownTimer = 0;
  private slashAngle = 0;
  private slashAlt = false;

  private kickTimer = 0;
  private kickCooldownTimer = 0;
  private kickDir: 1 | -1 = 1;

  private shootTimer = 0;
  private throwTimer = 0;
  private attackIdCounter = 0;

  // Shift 无敌冲刺与冲刺结束仁慈无敌尾帧（已按反馈移除擦弹护体无敌）
  private dashTimer = 0;
  private dashTailInvulnTimer = 0;
  private dashCooldownTimer = 0;
  private dashGhostTimer = 0;
  public grazeFlashTimer = 0;

  // 动画计时
  private animTime = 0;
  private animState: PlayerAnimState = 'idle';

  constructor(spawnX: number, spawnY: number) {
    this.x = spawnX;
    this.y = spawnY;
  }

  public get rect(): Rect {
    return { x: this.x, y: this.y, w: this.w, h: this.h };
  }

  public get grazeRect(): Rect {
    return expandRect(this.rect, PLAYER_CFG.GRAZE_PAD);
  }

  public get centerX(): number {
    return this.x + this.w / 2;
  }

  public get centerY(): number {
    return this.y + this.h / 2;
  }

  public get isDashing(): boolean {
    return this.dashTimer > 0;
  }

  public get isInvulnerable(): boolean {
    return this.dashTimer > 0 || this.dashTailInvulnTimer > 0 || !this.alive;
  }

  public get dashCooldownRatio(): number {
    return 1 - clamp(this.dashCooldownTimer / PLAYER_CFG.DASH_COOLDOWN, 0, 1);
  }

  public get isBarehanded(): boolean {
    return this.activeSlot === 'sword' && !this.hasSword;
  }

  public refreshDashCooldown(): void {
    this.dashCooldownTimer = 0;
    this.grazeFlashTimer = 0.5;
  }

  /** 踩到弹跳弹簧垫高空跃升并刷新二段跳 */
  public applyBounce(bounceVelY: number, audio: AudioManager, particles: ParticleSystem): void {
    this.vy = bounceVelY;
    this.onGround = false;
    this.coyoteTimer = 0;
    this.airJumpsLeft = PLAYER_CFG.MAX_AIR_JUMPS;
    this.dashTimer = 0;
    this.landSquashTimer = 0.12;
    this.bounceMomentumTimer = 0.18;
    audio.playBounce();
    particles.spawnLandDust(this.centerX, this.y + this.h);
  }

  public pickupWeapon(
    slot: WeaponSlot,
    ammo: number,
    audio: AudioManager,
    particles: ParticleSystem
  ): void {
    audio.playSfx('sfx_powerup', 0.45, slot === 'sword' ? 1.25 : 1.05);
    if (slot === 'sword') {
      this.hasSword = true;
      this.activeSlot = 'sword';
      particles.spawnText('拾回魔剑!', this.centerX, this.y - 8, '#72efdd', 0.65);
    } else if (slot === 'bow') {
      this.hasBow = true;
      this.bowAmmo = ammo;
      if (!this.hasSword) this.activeSlot = 'bow';
      particles.spawnText('获得短弓 [2]', this.centerX, this.y - 8, '#80edff', 0.75);
    } else {
      this.hasStaff = true;
      this.staffAmmo = ammo;
      if (!this.hasSword) this.activeSlot = 'staff';
      particles.spawnText('获得法杖 [3]', this.centerX, this.y - 8, '#ffd166', 0.75);
    }
  }

  public getActiveSlash(): ActiveSlash | null {
    if (this.slashTimer <= 0) return null;
    const progress = 1 - this.slashTimer / PLAYER_CFG.SLASH_DURATION;
    if (progress < 0.08 || progress > 0.78) return null;
    return {
      centerX: this.centerX,
      centerY: this.centerY,
      angle: this.slashAngle,
      reach: PLAYER_CFG.SLASH_REACH,
      deflectRadius: PLAYER_CFG.DEFLECT_RADIUS,
      attackId: this.attackIdCounter,
    };
  }

  public getActiveKick(): ActiveKick | null {
    if (this.kickTimer <= 0) return null;
    const progress = 1 - this.kickTimer / PLAYER_CFG.KICK_DURATION;
    if (progress < 0.08 || progress > 0.82) return null;
    const kw = 16;
    const kx = this.kickDir > 0 ? this.x + this.w - 3 : this.x - kw + 3;
    return {
      rect: { x: kx, y: this.y, w: kw, h: this.h },
      dir: this.kickDir,
      attackId: this.attackIdCounter,
    };
  }

  public kill(audio: AudioManager, particles: ParticleSystem): boolean {
    if (this.isInvulnerable) return false;
    this.alive = false;
    this.animState = 'death';
    this.animTime = 0;
    this.vx = -this.facing * 70;
    this.vy = -90;
    audio.playSfx('sfx_hurt', 0.55);
    audio.playGameOver();
    particles.burst(
      this.centerX,
      this.centerY,
      18,
      ['#ff2a54', '#ff6b6b', '#ffffff'],
      45,
      150,
      210,
      0.18,
      0.42,
      2
    );
    return true;
  }

  private handleWeaponSwitch(input: Input, audio: AudioManager, particles: ParticleSystem): void {
    let next: WeaponSlot | null = null;
    if (input.justPressed('weapon1')) {
      next = 'sword';
    } else if (input.justPressed('weapon2') && this.hasBow) {
      next = 'bow';
    } else if (input.justPressed('weapon3') && this.hasStaff) {
      next = 'staff';
    } else {
      const wheel = input.consumeWheelDir();
      if (wheel !== 0) {
        const owned: WeaponSlot[] = ['sword'];
        if (this.hasBow) owned.push('bow');
        if (this.hasStaff) owned.push('staff');
        if (owned.length > 1) {
          const idx = owned.indexOf(this.activeSlot);
          const nextIdx = (idx + wheel + owned.length) % owned.length;
          next = owned[nextIdx];
        }
      }
    }

    if (next && next !== this.activeSlot) {
      this.activeSlot = next;
      audio.playSfx('sfx_tap', 0.42, next === 'staff' ? 1.28 : next === 'bow' ? 1.12 : 0.94);
      const label =
        next === 'sword'
          ? this.hasSword
            ? '魔剑'
            : '空手(飞踢)'
          : next === 'bow'
            ? `短弓(${this.bowAmmo})`
            : `法杖(${this.staffAmmo})`;
      particles.spawnText(label, this.centerX, this.y - 8, '#9be7ff', 0.5);
    }
  }

  public update(
    realDt: number,
    currentTimeScale: number,
    input: Input,
    tilemap: Tilemap,
    audio: AudioManager,
    particles: ParticleSystem,
    projectiles: Projectile[],
    camX: number,
    camY: number,
    autoAimAngle: number | null = null
  ): void {
    if (this.grazeFlashTimer > 0) this.grazeFlashTimer = Math.max(0, this.grazeFlashTimer - realDt);

    // 鼠标/触屏瞄准永远按真实帧率实时响应：
    // 手机轮盘滑瞄优先 > 点画布手动瞄准 > 手机自动锁敌 > PC 鼠标瞄准 > 面朝方向
    const playerScreenX = this.centerX - camX;
    const playerScreenY = this.centerY - camY;
    if (input.isTouchMode && (input.wheelAimActive || input.wheelAimHoldTimer > 0)) {
      this.aimAngle = input.wheelAimAngle;
    } else if (input.isTouchMode && input.touchAimTimer <= 0 && autoAimAngle !== null) {
      this.aimAngle = autoAimAngle;
    } else if (input.hasMousePos && (!input.isTouchMode || input.touchAimTimer > 0)) {
      this.aimAngle = Math.atan2(input.mouseY - playerScreenY, input.mouseX - playerScreenX);
    } else {
      this.aimAngle = this.facing > 0 ? 0 : Math.PI;
    }

    if (!this.alive) {
      this.isDrivingTime = false;
      this.vy = Math.min(PLAYER_CFG.MAX_FALL_SPEED, this.vy + PLAYER_CFG.GRAVITY * realDt);
      this.vx *= 0.9;
      const res = tilemap.moveAndCollide(this.rect, this.vx, this.vy, realDt);
      this.x = res.x;
      this.y = res.y;
      this.vx = res.vx;
      this.vy = res.vy;
      this.animTime += realDt;
      return;
    }

    // 1. 武器切换与跳跃缓冲（零延迟捕获）
    this.handleWeaponSwitch(input, audio, particles);
    input.captureActionBuffer('jump', PLAYER_CFG.JUMP_BUFFER_TIME);

    const moveInput = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    const holdingJump = input.isDown('jump');
    /** 按住 S / ↓：地面原地放流时间 (1.0×)，空中沿原抛物线自然流逝落地（绝不锐角拐弯） */
    const holdingFlow = input.isDown('down');
    const aimFacing: 1 | -1 = Math.cos(this.aimAngle) >= 0 ? 1 : -1;

    // 2. 即时触发 Shift 无敌冲刺
    if (input.justPressed('dash') && this.dashCooldownTimer <= 0 && this.dashTimer <= 0) {
      this.facing = moveInput !== 0 ? (moveInput > 0 ? 1 : -1) : aimFacing;
      this.dashTimer = PLAYER_CFG.DASH_DURATION;
      this.dashCooldownTimer = PLAYER_CFG.DASH_COOLDOWN;
      this.dashGhostTimer = 0;
      this.slashTimer = 0;
      this.kickTimer = 0;
      this.shootTimer = 0;
      this.vx = this.facing * PLAYER_CFG.DASH_SPEED;
      this.vy = 0;
      audio.playDash();
      particles.burst(
        this.centerX,
        this.centerY + 3,
        8,
        ['#9be7ff', '#ffffff', '#4cc9f0'],
        25,
        75,
        20,
        0.14,
        0.26,
        2
      );
    }

    // 3. 即时触发右键 / Q 投掷武器
    if (input.justPressed('throwWeapon') && this.dashTimer <= 0 && this.throwTimer <= 0) {
      if (this.activeSlot === 'sword' && this.hasSword) {
        this.hasSword = false;
        this.facing = aimFacing;
        this.throwTimer = PLAYER_CFG.THROW_ANIM_DURATION;
        this.slashTimer = 0;
        const speed = PLAYER_CFG.THROW_SWORD_SPEED;
        projectiles.push(
          new Projectile(
            'thrown_sword',
            true,
            this.centerX - 6 + Math.cos(this.aimAngle) * 8,
            this.centerY - 4 + Math.sin(this.aimAngle) * 8,
            Math.cos(this.aimAngle) * speed,
            Math.sin(this.aimAngle) * speed,
            12,
            8,
            3.0
          )
        );
        audio.playThrow();
        particles.spawnText('扔出魔剑!', this.centerX, this.y - 8, '#72efdd', 0.5);
      } else if (this.activeSlot === 'bow' && this.hasBow) {
        this.hasBow = false;
        this.bowAmmo = 0;
        this.activeSlot = 'sword';
        this.facing = aimFacing;
        this.throwTimer = PLAYER_CFG.THROW_ANIM_DURATION;
        const speed = PLAYER_CFG.THROW_WEAPON_SPEED;
        projectiles.push(
          new Projectile(
            'thrown_weapon',
            true,
            this.centerX - 5,
            this.centerY - 5,
            Math.cos(this.aimAngle) * speed,
            Math.sin(this.aimAngle) * speed - 25,
            10,
            10,
            2.2,
            'bow'
          )
        );
        audio.playThrow();
        particles.spawnText('投掷短弓!', this.centerX, this.y - 8, '#80edff', 0.5);
      } else if (this.activeSlot === 'staff' && this.hasStaff) {
        this.hasStaff = false;
        this.staffAmmo = 0;
        this.activeSlot = 'sword';
        this.facing = aimFacing;
        this.throwTimer = PLAYER_CFG.THROW_ANIM_DURATION;
        const speed = PLAYER_CFG.THROW_WEAPON_SPEED;
        projectiles.push(
          new Projectile(
            'thrown_weapon',
            true,
            this.centerX - 5,
            this.centerY - 5,
            Math.cos(this.aimAngle) * speed,
            Math.sin(this.aimAngle) * speed - 25,
            10,
            10,
            2.2,
            'staff'
          )
        );
        audio.playThrow();
        particles.spawnText('投掷法杖!', this.centerX, this.y - 8, '#ffd166', 0.5);
      }
    }

    // 4. 即时触发鼠标左键攻击（允许在冲刺中提前取消接挥剑弹反/飞踢，保留 0.10s 尾帧无敌！）
    if (input.justPressed('attack')) {
      const cancelDashForAttack = (): void => {
        if (this.dashTimer > 0) {
          this.dashTimer = 0;
          this.dashTailInvulnTimer = Math.max(this.dashTailInvulnTimer, 0.1);
          this.vx *= 0.45;
        }
      };

      if (this.activeSlot === 'sword') {
        if (this.hasSword && this.slashTimer <= 0 && this.slashCooldownTimer <= 0) {
          cancelDashForAttack();
          // 手机端若使用了“斩键滑瞄”，自动朝所划方向转身挥斩；PC 与轻点则保持面朝方向挥剑
          if (input.isTouchMode && input.wheelAimHoldTimer > 0) {
            this.facing = aimFacing;
          }
          const faceAngle = this.facing > 0 ? 0 : Math.PI;
          this.slashAngle = faceAngle;
          this.slashTimer = PLAYER_CFG.SLASH_DURATION;
          this.slashAlt = !this.slashAlt;
          this.attackIdCounter++;
          this.animTime = 0;
          this.vx += this.facing * 32;
          audio.playSfx('sfx_sword', 0.48, this.slashAlt ? 1.12 : 0.96);
          particles.spawnSlashArc(
            this.centerX + this.facing * 4,
            this.centerY,
            faceAngle,
            '#72efdd',
            22
          );
        } else if (!this.hasSword && this.kickTimer <= 0 && this.kickCooldownTimer <= 0) {
          cancelDashForAttack();
          // 空手飞踢同样严格踢向当前面朝方向
          this.kickDir = this.facing;
          this.kickTimer = PLAYER_CFG.KICK_DURATION;
          this.attackIdCounter++;
          this.animTime = 0;
          this.vx = this.kickDir * PLAYER_CFG.KICK_SPEED;
          if (this.onGround) this.vy = -48;
          audio.playKick();
          particles.burst(
            this.centerX + this.kickDir * 6,
            this.centerY + 2,
            8,
            ['#ffffff', '#ffe66d'],
            35,
            95,
            60,
            0.12,
            0.24,
            2
          );
        }
      } else if (this.activeSlot === 'bow' && this.hasBow && this.shootTimer <= 0) {
        if (this.bowAmmo > 0) {
          cancelDashForAttack();
          this.bowAmmo--;
          this.facing = aimFacing;
          this.shootTimer = PLAYER_CFG.BOW_DURATION;
          this.animTime = 0;
          const speed = PLAYER_CFG.PLAYER_ARROW_SPEED;
          projectiles.push(
            new Projectile(
              'arrow',
              true,
              this.centerX - 6 + Math.cos(this.aimAngle) * 8,
              this.centerY - 3 + Math.sin(this.aimAngle) * 8,
              Math.cos(this.aimAngle) * speed,
              Math.sin(this.aimAngle) * speed,
              12,
              6,
              2.4
            )
          );
          audio.playSfx('sfx_shoot', 0.48);
          if (this.bowAmmo === 0) {
            particles.spawnText(
              input.isTouchMode ? '箭已用完 · 点「扔弓」砸晕!' : '箭已用完 · 右键可扔出砸晕!',
              this.centerX,
              this.y - 10,
              '#ffd166',
              0.95
            );
          }
        } else {
          audio.playSfx('sfx_tap', 0.35, 0.65);
          particles.spawnText(
            input.isTouchMode ? '0发 · 点「扔弓」砸晕!' : '0发 · 右键可掷出砸晕!',
            this.centerX,
            this.y - 10,
            '#ffb4a2',
            0.75
          );
        }
      } else if (this.activeSlot === 'staff' && this.hasStaff && this.shootTimer <= 0) {
        if (this.staffAmmo > 0) {
          cancelDashForAttack();
          this.staffAmmo--;
          this.facing = aimFacing;
          this.shootTimer = PLAYER_CFG.STAFF_DURATION;
          this.animTime = 0;
          const speed = PLAYER_CFG.PLAYER_FIREBALL_SPEED;
          projectiles.push(
            new Projectile(
              'fireball',
              true,
              this.centerX - 5 + Math.cos(this.aimAngle) * 9,
              this.centerY - 5 + Math.sin(this.aimAngle) * 9,
              Math.cos(this.aimAngle) * speed,
              Math.sin(this.aimAngle) * speed,
              10,
              10,
              3.0
            )
          );
          audio.playSfx('sfx_explosion', 0.32, 1.35);
          if (this.staffAmmo === 0) {
            particles.spawnText(
              input.isTouchMode ? '法力耗尽 · 点「扔杖」砸晕!' : '法力耗尽 · 右键可扔出砸晕!',
              this.centerX,
              this.y - 10,
              '#ffd166',
              0.95
            );
          }
        } else {
          audio.playSfx('sfx_tap', 0.35, 0.65);
          particles.spawnText(
            input.isTouchMode ? '0发 · 点「扔杖」砸晕!' : '0发 · 右键可掷出砸晕!',
            this.centerX,
            this.y - 10,
            '#ffb4a2',
            0.75
          );
        }
      }
    }

    // 5. 即时响应起跳 / 二段跳（冲刺中随时按 Space 可提前取消冲刺接跳跃变向，并带 0.10s 无敌尾帧！）
    let jumpedThisFrame = false;
    let dropThrough = false;
    if (this.kickTimer <= 0) {
      if (this.onGround) {
        this.coyoteTimer = PLAYER_CFG.COYOTE_TIME;
        this.airJumpsLeft = PLAYER_CFG.MAX_AIR_JUMPS;
      }

      const cancelDashForJump = (): void => {
        if (this.dashTimer > 0) {
          this.dashTimer = 0;
          this.dashTailInvulnTimer = Math.max(this.dashTailInvulnTimer, 0.1);
          this.vx *= 0.6;
        }
      };

      if (this.coyoteTimer > 0 && input.consumeBuffer('jump')) {
        cancelDashForJump();
        const footCol = Math.floor(this.centerX / 16);
        const belowRow = Math.floor((this.y + this.h + 2) / 16);
        if (holdingFlow && this.onGround && tilemap.isPlatform(footCol, belowRow)) {
          dropThrough = true;
          this.y += 3;
          this.vy = 40;
          this.onGround = false;
          this.coyoteTimer = 0;
          jumpedThisFrame = true;
        } else {
          this.vy = -PLAYER_CFG.JUMP_SPEED;
          this.onGround = false;
          this.coyoteTimer = 0;
          jumpedThisFrame = true;
          audio.playSfx('sfx_jump', 0.42);
          particles.spawnLandDust(this.centerX, this.y + this.h);
        }
      } else if (
        !this.onGround &&
        this.coyoteTimer <= 0 &&
        this.airJumpsLeft > 0 &&
        input.consumeBuffer('jump')
      ) {
        cancelDashForJump();
        this.airJumpsLeft--;
        this.vy = -PLAYER_CFG.DOUBLE_JUMP_SPEED;
        this.landSquashTimer = 0.08;
        jumpedThisFrame = true;
        if (moveInput !== 0) {
          this.facing = moveInput > 0 ? 1 : -1;
          this.vx = moveInput * PLAYER_CFG.MOVE_SPEED;
        }
        audio.playSfx('sfx_jump', 0.44, 1.32);
        particles.spawnDoubleJumpRing(this.centerX, this.y + this.h);
      }

      if (input.justReleased('jump') && this.vy < -70 && (moveInput !== 0 || holdingFlow)) {
        this.vy *= 0.56;
      }
    }

    // 6. 方案 A 核心判定：完全由玩家主动输入驱动时间（地上/空中完全统一！）
    this.isDrivingTime =
      moveInput !== 0 ||
      holdingJump ||
      holdingFlow ||
      jumpedThisFrame ||
      this.bounceMomentumTimer > 0 ||
      this.dashTimer > 0 ||
      this.slashTimer > 0 ||
      this.kickTimer > 0 ||
      this.shootTimer > 0 ||
      this.throwTimer > 0;

    // 同步时间步长：主动动作/按键时 1.0×，松手时连同主角重力与抛物线一起 0.04× 凌空凝固！
    const simDt = this.isDrivingTime ? realDt : realDt * currentTimeScale;

    if (this.bounceMomentumTimer > 0) {
      this.bounceMomentumTimer = Math.max(0, this.bounceMomentumTimer - simDt);
    }
    if (this.dashCooldownTimer > 0) {
      this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - simDt);
    }
    if (this.dashTailInvulnTimer > 0) {
      this.dashTailInvulnTimer = Math.max(0, this.dashTailInvulnTimer - simDt);
    }
    if (this.slashCooldownTimer > 0) {
      this.slashCooldownTimer = Math.max(0, this.slashCooldownTimer - simDt);
    }
    if (this.kickCooldownTimer > 0) {
      this.kickCooldownTimer = Math.max(0, this.kickCooldownTimer - simDt);
    }
    if (this.landSquashTimer > 0) {
      this.landSquashTimer = Math.max(0, this.landSquashTimer - simDt);
    }
    if (!this.onGround && this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - simDt);
    }

    // 7. 按 simDt 推进物理（松手时空中完美保持原有速度矢量，按 S 顺着原抛物线滑落零锐角！）
    if (this.dashTimer > 0) {
      this.dashTimer -= simDt;
      this.vx = this.facing * PLAYER_CFG.DASH_SPEED;
      this.vy = 0;
      this.dashGhostTimer -= simDt;
      if (this.dashGhostTimer <= 0) {
        this.dashGhostTimer = 0.03;
        particles.spawnGhost(
          'soldier_walk',
          200,
          0,
          100,
          100,
          this.centerX - 50,
          this.y + this.h - 57,
          100,
          100,
          this.facing < 0
        );
      }
      if (this.dashTimer <= 0) {
        this.vx *= 0.45;
        // 冲刺结束赋予 0.10s 仁慈无敌尾帧，彻底消除无敌刚断脸接子弹的冤死感
        this.dashTailInvulnTimer = Math.max(this.dashTailInvulnTimer, 0.1);
      }
    } else if (this.kickTimer > 0) {
      this.kickTimer -= simDt;
      this.vx *= Math.pow(0.94, simDt * 60);
      this.applyGravity(simDt);
      if (this.kickTimer <= 0) {
        this.kickCooldownTimer = PLAYER_CFG.KICK_COOLDOWN;
      }
    } else {
      const speedMult = this.shootTimer > 0 ? 0.45 : this.slashTimer > 0 ? 0.75 : 1.0;
      const targetVx = moveInput * PLAYER_CFG.MOVE_SPEED * speedMult;

      if (this.onGround) {
        const accel = moveInput !== 0 ? PLAYER_CFG.GROUND_ACCEL : PLAYER_CFG.GROUND_DECEL;
        if (this.vx < targetVx) {
          this.vx = Math.min(targetVx, this.vx + accel * simDt);
        } else if (this.vx > targetVx) {
          this.vx = Math.max(targetVx, this.vx - accel * simDt);
        }
        // 地面松手干脆停步，不拖尾
        if (moveInput === 0 && Math.abs(this.vx) < 12) {
          this.vx = 0;
        }
      } else {
        // 空中：有 A/D 输入时灵活空控；仅按 S 放流时间时极低阻尼保留原始抛物线弧度！
        const airAccel = moveInput !== 0 ? PLAYER_CFG.AIR_ACCEL : holdingFlow ? 22 : PLAYER_CFG.AIR_DECEL;
        if (this.vx < targetVx) {
          this.vx = Math.min(targetVx, this.vx + airAccel * simDt);
        } else if (this.vx > targetVx) {
          this.vx = Math.max(targetVx, this.vx - airAccel * simDt);
        }
      }

      if (moveInput !== 0 && this.slashTimer <= 0 && this.shootTimer <= 0 && this.throwTimer <= 0) {
        this.facing = moveInput > 0 ? 1 : -1;
      }

      this.applyGravity(simDt);
      if (dropThrough) {
        this.dropThroughTimer = 0.14;
      }
    }

    // 8. 递减攻击动画计时
    if (this.slashTimer > 0) {
      this.slashTimer -= simDt;
      if (this.slashTimer <= 0) this.slashCooldownTimer = PLAYER_CFG.SLASH_COOLDOWN;
    }
    if (this.shootTimer > 0) this.shootTimer = Math.max(0, this.shootTimer - simDt);
    if (this.throwTimer > 0) this.throwTimer = Math.max(0, this.throwTimer - simDt);

    // 9. 轴分离瓦片碰撞
    if (this.dropThroughTimer > 0) {
      this.dropThroughTimer = Math.max(0, this.dropThroughTimer - simDt);
    }
    const wasOnGround = this.onGround;
    const prevVy = this.vy;
    const col = tilemap.moveAndCollide(this.rect, this.vx, this.vy, simDt, this.dropThroughTimer > 0);
    this.x = col.x;
    this.y = col.y;
    this.vx = col.vx;
    this.vy = col.vy;
    this.onGround = col.onGround;

    if (!wasOnGround && this.onGround && prevVy > 95) {
      this.landSquashTimer = 0.09;
      audio.playLand();
      particles.spawnLandDust(this.centerX, this.y + this.h);
    }

    if (this.onGround && Math.abs(this.vx) > 65 && this.dashTimer <= 0) {
      this.runDustTimer -= simDt;
      if (this.runDustTimer <= 0) {
        this.runDustTimer = 0.24;
        particles.spawnRunDust(this.centerX, this.y + this.h, this.facing);
      }
    }

    this.updateAnimationState(simDt);
  }

  private applyGravity(dt: number): void {
    let mult = 1.0;
    if (Math.abs(this.vy) < PLAYER_CFG.APEX_VEL_THRESHOLD && !this.onGround) {
      mult = PLAYER_CFG.APEX_GRAVITY_MULT;
    } else if (this.vy > 0) {
      mult = PLAYER_CFG.FALL_GRAVITY_MULT;
    }
    this.vy = Math.min(PLAYER_CFG.MAX_FALL_SPEED, this.vy + PLAYER_CFG.GRAVITY * mult * dt);
  }

  private updateAnimationState(dt: number): void {
    let next: PlayerAnimState = 'idle';
    if (this.dashTimer > 0) next = 'dash';
    else if (this.slashTimer > 0) next = 'slash';
    else if (this.kickTimer > 0) next = 'kick';
    else if (this.shootTimer > 0) next = 'bow';
    else if (this.throwTimer > 0) next = 'throw';
    else if (!this.onGround) next = this.vy < 0 ? 'jump' : 'fall';
    else if (Math.abs(this.vx) > 10) next = 'walk';

    if (next !== this.animState) {
      this.animState = next;
      this.animTime = 0;
    } else {
      this.animTime += dt;
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number
  ): void {
    let key: ImageKey = 'soldier_idle';
    let frame = 0;

    switch (this.animState) {
      case 'idle':
        key = 'soldier_idle';
        frame = Math.floor(this.animTime * 8) % 6;
        break;
      case 'walk':
        key = 'soldier_walk';
        frame = Math.floor(this.animTime * 13) % 8;
        break;
      case 'jump':
      case 'kick':
        key = 'soldier_walk';
        frame = 1;
        break;
      case 'fall':
        key = 'soldier_walk';
        frame = 5;
        break;
      case 'dash':
        key = 'soldier_walk';
        frame = 2;
        break;
      case 'slash': {
        key = this.slashAlt ? 'soldier_attack1' : 'soldier_attack2';
        const p = 1 - this.slashTimer / PLAYER_CFG.SLASH_DURATION;
        frame = clamp(Math.floor(p * 6), 0, 5);
        break;
      }
      case 'bow': {
        key = this.activeSlot === 'bow' ? 'soldier_attack3' : 'soldier_attack2';
        const total = this.activeSlot === 'bow' ? PLAYER_CFG.BOW_DURATION : PLAYER_CFG.STAFF_DURATION;
        const maxFrames = this.activeSlot === 'bow' ? 9 : 6;
        const p = 1 - this.shootTimer / total;
        frame = clamp(Math.floor(p * maxFrames), 0, maxFrames - 1);
        break;
      }
      case 'throw': {
        key = 'soldier_attack1';
        const p = 1 - this.throwTimer / PLAYER_CFG.THROW_ANIM_DURATION;
        frame = clamp(Math.floor(p * 6), 0, 5);
        break;
      }
      case 'death':
        key = 'soldier_death';
        frame = Math.min(3, Math.floor(this.animTime * 10));
        break;
    }

    const img = assets.get(key);
    const footX = Math.round(this.centerX - camX);
    const footY = Math.round(this.y + this.h - camY);

    let scaleX = 1;
    let scaleY = 1;
    if (this.landSquashTimer > 0) {
      scaleX = 1.12;
      scaleY = 0.88;
    } else if (this.dashTimer > 0 || this.kickTimer > 0) {
      scaleX = 1.2;
      scaleY = 0.86;
    } else if (!this.onGround && this.vy < -110) {
      scaleX = 0.92;
      scaleY = 1.08;
    }

    if (this.onGround && this.alive) {
      ctx.fillStyle = 'rgba(10, 8, 18, 0.42)';
      ctx.fillRect(footX - 6, footY - 1, 12, 2);
    }

    // 凌空定格时脚下浮现极淡冰蓝悬浮光环，视觉直觉更自然
    if (!this.onGround && !this.isDrivingTime && this.alive) {
      ctx.fillStyle = 'rgba(76, 201, 240, 0.35)';
      ctx.fillRect(footX - 6, footY, 12, 2);
    }

    if (this.grazeFlashTimer > 0 && this.alive) {
      ctx.save();
      ctx.strokeStyle = `rgba(76, 201, 240, ${this.grazeFlashTimer * 1.8})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(footX, footY - 8, 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.alive) {
      const aimX = Math.round(this.centerX + Math.cos(this.aimAngle) * 16 - camX);
      const aimY = Math.round(this.centerY + Math.sin(this.aimAngle) * 16 - camY);
      ctx.fillStyle = this.isBarehanded ? '#ffe66d' : '#72efdd';
      ctx.fillRect(aimX - 1, aimY - 1, 2, 2);
    }

    ctx.save();
    ctx.translate(footX, footY);
    ctx.scale(this.facing * scaleX, scaleY);
    ctx.drawImage(img, frame * 100, 0, 100, 100, -50, -57, 100, 100);
    ctx.restore();

    if (this.kickTimer > 0 && this.alive) {
      const kx = Math.round(this.centerX + this.kickDir * 9 - camX);
      const ky = Math.round(this.centerY + 1 - camY);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(kx - 2, ky - 2, 5, 4);
      ctx.fillStyle = '#ffe66d';
      ctx.fillRect(kx - this.kickDir * 3, ky - 1, 3, 2);
    }
  }
}

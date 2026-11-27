import { AssetLoader } from './AssetLoader';
import { AudioManager } from './AudioManager';
import { Camera } from './Camera';
import {
  FIXED_DT,
  GAME_HEIGHT,
  GAME_WIDTH,
  type GameState,
  MAX_FRAME_DT,
  rectsOverlap,
  TILE_SIZE,
  TIME_CFG,
} from './Constants';
import { Input } from './Input';
import { ReplayRecorder } from './ReplayRecorder';
import {
  Archer,
  DiveBat,
  EmberWarlord,
  ExplosiveSlime,
  Mage,
  ShieldBearer,
  type TacticalEnemy,
  ThornOverlord,
  VenomSnake,
} from '../entities/Enemies';
import {
  BouncePad,
  DroppedWeapon,
  FireballTurret,
  Sawblade,
  SpikeTrap,
} from '../entities/Objects';
import { Player } from '../entities/Player';
import { Projectile } from '../entities/Projectile';
import { ParticleSystem } from '../fx/ParticleSystem';
import { HUD } from '../ui/HUD';
import { Overlay, type OverlayAction, type RunSummary } from '../ui/Overlay';
import { UiCanvas } from '../ui/UiCanvas';
import { LEVELS, type LevelConfig } from '../world/LevelData';
import { ParallaxBackground } from '../world/Parallax';
import { Tilemap } from '../world/Tilemap';

/** 点到线段的最短距离（用于第 4 关终极 Boss 全屏红激光精确判定与冲刺擦弹） */
function pointToSegmentDist(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/**
 * 凝时之刃 (Stillblade) 主游戏引擎（完整 4 关 + 8 种怪物 + 1.0× 实时通关回放 + 可视化选关 + 手机触屏适配）
 */
export class Game {
  private readonly ctx: CanvasRenderingContext2D;
  public readonly ui: UiCanvas;
  private readonly input: Input;
  private readonly assets = new AssetLoader();
  private readonly audio = new AudioManager();
  private readonly camera = new Camera();
  private readonly particles = new ParticleSystem();
  private readonly hud = new HUD();
  private readonly overlay = new Overlay();
  private readonly parallax = new ParallaxBackground('forest');
  private readonly replay = new ReplayRecorder();

  private state: GameState = 'LOADING';
  private rafId = 0;
  private lastTimestamp = 0;
  private accumulator = 0;

  // 时间流速、护眼平滑视觉权重、顿帧、闪屏与秒重开
  private timeScale: number = TIME_CFG.IDLE_SCALE;
  private idleHoldTimer = 0;
  private slowVisualBlend = 1;
  private hitstopTimer = 0;
  private deathRestartTimer = 0;
  private deathFlashAlpha = 0;
  private cyanFlashAlpha = 0;
  private roomClearDelay = 0;
  private victoryFireworkTimer = 0;
  private pendingReplayWorldDt = 0;
  private replayReturnState: 'LEVEL_CLEAR' | 'VICTORY' = 'LEVEL_CLEAR';
  private scrubbingReplay = false;
  private wasPausedBeforeScrub = false;

  // 当前关卡运行时实体
  private stageIndex = 0;
  private levelCfg: LevelConfig = LEVELS[0];
  private tilemap!: Tilemap;
  private player!: Player;
  private enemies: TacticalEnemy[] = [];
  private finalBoss: ThornOverlord | null = null;
  private projectiles: Projectile[] = [];
  private droppedWeapons: DroppedWeapon[] = [];
  private spikes: SpikeTrap[] = [];
  private saws: Sawblade[] = [];
  private bouncePads: BouncePad[] = [];
  private turrets: FireballTurret[] = [];

  private lastKickHitId = -1;
  private readonly slashHitIds = new Set<string>();

  // 横幅与统计
  private bannerText = '';
  private bannerSub = '';
  private bannerTimer = 0;

  // 移动端右手扇形轮盘 DOM 缓存（仅在状态变化时轻量同步）
  private readonly touchAtkBtn = document.getElementById('btn-touch-atk');
  private readonly touchAtkIcon = document.getElementById('icon-touch-atk');
  private readonly touchAtkLabel = document.getElementById('label-touch-atk');
  private readonly touchAtkSub = document.getElementById('sub-touch-atk');
  private readonly touchThrowLabel = document.getElementById('label-touch-throw');
  private readonly touchDashBtn = document.getElementById('btn-touch-dash');
  private readonly touchCycleBtn = document.getElementById('btn-touch-cycle');
  private lastTouchUiKey = '';

  private elapsedSec = 0;
  private deaths = 0;
  private deflects = 0;
  private grazes = 0;
  private swordThrowKills = 0;
  private meatShieldBlocks = 0;
  private totalKills = 0;

  constructor(canvas: HTMLCanvasElement, uiCanvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法获取 Canvas 2D 上下文');
    }
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.ui = new UiCanvas(uiCanvas);
    this.input = new Input(uiCanvas);
  }

  public async start(): Promise<void> {
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);

    try {
      await this.assets.loadAll();
      this.state = 'TITLE';
      this.parallax.setTheme('forest');
    } catch (err) {
      console.error(err);
    }
  }

  private loop = (timestamp: number): void => {
    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, rawDt));

    this.accumulator += frameDt;
    while (this.accumulator >= FIXED_DT) {
      this.fixedUpdate(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }

    this.render();

    // 按精确模拟世界时间 (worldDt) 录制无时停灰暗滤镜的纯净全彩回放帧，彻底消除回放闪烁！
    if (this.state === 'PLAYING' && this.player?.alive && this.pendingReplayWorldDt > 0) {
      const camX = this.camera.renderX;
      const camY = this.camera.renderY;
      this.replay.recordWithRenderer(this.pendingReplayWorldDt, this.levelCfg.subtitle, (rctx) => {
        this.renderScenePass(rctx, camX, camY, 0, false);
      });
      this.pendingReplayWorldDt = 0;
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private startFromStage(index: number): void {
    this.elapsedSec = 0;
    this.deaths = 0;
    this.deflects = 0;
    this.grazes = 0;
    this.swordThrowKills = 0;
    this.meatShieldBlocks = 0;
    this.totalKills = 0;
    this.replay.resetStage();
    this.loadStage(index, true);
    this.state = 'PLAYING';
  }

  private loadStage(index: number, showIntroBanner = true): void {
    this.stageIndex = index;
    this.levelCfg = LEVELS[index];
    this.tilemap = new Tilemap(this.levelCfg.grid, this.levelCfg.theme);
    this.parallax.setTheme(this.levelCfg.theme);
    this.camera.setWorldBounds(this.tilemap.width, this.tilemap.height);

    this.particles.clear();
    this.enemies = [];
    this.finalBoss = null;
    this.projectiles = [];
    this.droppedWeapons = [];
    this.spikes = [];
    this.saws = [];
    this.bouncePads = [];
    this.turrets = [];
    this.slashHitIds.clear();
    this.lastKickHitId = -1;
    this.replay.resetStage();
    this.pendingReplayWorldDt = 0;

    this.timeScale = TIME_CFG.IDLE_SCALE;
    this.idleHoldTimer = 0.2;
    this.slowVisualBlend = 1;
    this.hitstopTimer = 0;
    this.deathRestartTimer = 0;
    this.cyanFlashAlpha = 0;
    this.roomClearDelay = 0;

    let spawnX = 3 * TILE_SIZE;
    let spawnY = 10 * TILE_SIZE;
    const isSnow = this.levelCfg.theme === 'snow';

    for (let r = 0; r < this.levelCfg.grid.length; r++) {
      const line = this.levelCfg.grid[r];
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        const wx = c * TILE_SIZE;
        const wy = r * TILE_SIZE;
        switch (ch) {
          case 'P':
            spawnX = wx + 3;
            spawnY = wy;
            break;
          case 'K':
            this.droppedWeapons.push(
              new DroppedWeapon('sword', wx + 8, wy + 10, 1, Math.PI * 0.5, true)
            );
            break;
          case 'A':
            this.enemies.push(new Archer(wx, wy));
            break;
          case 'M':
            this.enemies.push(new Mage(wx, wy));
            break;
          case 'D':
            this.enemies.push(new ShieldBearer(wx, wy));
            break;
          case 'f':
            this.enemies.push(new DiveBat(wx, wy));
            break;
          case 's':
            this.enemies.push(new ExplosiveSlime(wx, wy));
            break;
          case 'n':
            this.enemies.push(new VenomSnake(wx, wy));
            break;
          case 'B':
            this.enemies.push(new EmberWarlord(wx, wy));
            break;
          case 'O': {
            const overlord = new ThornOverlord(wx, wy);
            this.finalBoss = overlord;
            this.enemies.push(overlord);
            break;
          }
          case '^':
            this.spikes.push(new SpikeTrap(wx, wy, false, isSnow));
            break;
          case 'v':
            this.spikes.push(new SpikeTrap(wx, wy, true, isSnow));
            break;
          case '*':
            this.saws.push(new Sawblade(wx + 8, wy + 8, false, 26));
            break;
          case '|':
            this.saws.push(new Sawblade(wx + 8, wy + 8, true, 24, 0.8));
            break;
          case 'G':
            this.turrets.push(new FireballTurret(wx, wy, -1));
            break;
          case 'U':
            this.bouncePads.push(new BouncePad(wx, wy));
            break;
        }
      }
    }

    this.player = new Player(spawnX, spawnY);
    if (this.levelCfg.startBarehanded) {
      this.player.hasSword = false;
      this.player.activeSlot = 'sword';
    }

    this.camera.snapTo(this.player.centerX, this.player.centerY);
    this.audio.playBgm(this.levelCfg.bgm, 0.22);

    if (showIntroBanner) {
      this.bannerText = this.levelCfg.name;
      this.bannerSub = this.levelCfg.subtitle;
      this.bannerTimer = 2.0;
    }
  }

  private handleOverlayAction(action: OverlayAction): void {
    this.audio.playSfx('sfx_tap', 0.45);
    switch (action.type) {
      case 'start_stage':
        this.startFromStage(action.stageIndex);
        break;
      case 'resume':
        this.state = 'PLAYING';
        break;
      case 'restart_stage':
        this.loadStage(this.stageIndex, false);
        this.state = 'PLAYING';
        break;
      case 'to_title':
        this.audio.stopBgm();
        this.state = 'TITLE';
        break;
      case 'next_stage':
        this.loadStage(this.stageIndex + 1, true);
        this.state = 'PLAYING';
        break;
      case 'play_replay':
        this.replayReturnState = this.state === 'VICTORY' ? 'VICTORY' : 'LEVEL_CLEAR';
        this.scrubbingReplay = false;
        this.replay.startPlayback(true);
        this.state = 'REPLAY';
        break;
      case 'replay_restart':
        this.replay.startPlayback(false);
        break;
      case 'replay_toggle_pause':
        this.replay.togglePause();
        break;
      case 'replay_speed_delta':
        this.replay.adjustSpeed(action.delta);
        break;
      case 'replay_speed_reset':
        this.replay.setSpeed(1.0);
        break;
      case 'exit_replay':
        this.scrubbingReplay = false;
        this.state = this.replayReturnState;
        if (this.state === 'VICTORY') this.victoryFireworkTimer = 0.1;
        break;
    }
  }

  /** 触发范围大爆炸（自爆烈焰史莱姆使用，能炸穿重甲盾兵或震碎 Boss 护盾） */
  private triggerAreaExplosion(
    cx: number,
    cy: number,
    radius: number,
    harmPlayer = false,
    reason = '连锁爆破!'
  ): void {
    this.audio.playSfx('sfx_explosion', 0.6, 0.9);
    this.particles.spawnBombExplosion(cx, cy);
    this.camera.addShake(0.62);
    this.hitstopTimer = Math.max(this.hitstopTimer, 0.065);

    // 炸伤范围内所有敌人（包括重甲盾兵与破盾状态 Boss；魔能护盾 Boss 直接破盾！）
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dist = Math.hypot(enemy.centerX - cx, enemy.centerY - cy);
      if (dist <= radius + (enemy.isBoss ? 14 : 6)) {
        if (enemy.hasMagicShield()) {
          enemy.breakMagicShield(this.particles, this.audio);
        }
        const killed = enemy.damage(
          1,
          (enemy.centerX >= cx ? 1 : -1) * 140,
          this.particles,
          this.audio,
          this.droppedWeapons,
          reason
        );
        if (killed) this.totalKills++;
      }
    }

    // 若为敌方史莱姆贴脸自爆且玩家不在冲刺无敌帧内
    if (harmPlayer && this.player.alive && !this.player.isInvulnerable) {
      const pDist = Math.hypot(this.player.centerX - cx, this.player.centerY - cy);
      if (pDist <= radius * 0.62) {
        this.triggerPlayerDeath();
      }
    }
  }

  private triggerPlayerDeath(): void {
    if (!this.player.kill(this.audio, this.particles)) return;
    this.deaths++;
    this.deathRestartTimer = TIME_CFG.DEATH_RESTART_DELAY;
    this.deathFlashAlpha = 0.65;
    this.camera.addShake(0.8);
    this.hitstopTimer = 0.045;
  }

  private fixedUpdate(realDt: number): void {
    if (this.input.hasAnyInteraction()) {
      this.audio.unlock();
    }
    if (this.input.justPressed('mute')) {
      this.audio.toggleMute();
    }

    // F1 ~ F4 随时直达任意关卡
    if (this.state !== 'LOADING') {
      if (this.input.justPressed('stage1')) {
        this.startFromStage(0);
        this.input.endFrame();
        return;
      }
      if (this.input.justPressed('stage2')) {
        this.startFromStage(1);
        this.input.endFrame();
        return;
      }
      if (this.input.justPressed('stage3') && LEVELS.length >= 3) {
        this.startFromStage(2);
        this.input.endFrame();
        return;
      }
      if (this.input.justPressed('stage4') && LEVELS.length >= 4) {
        this.startFromStage(3);
        this.input.endFrame();
        return;
      }
    }

    this.overlay.update(realDt);

    if (this.state === 'LOADING') {
      this.input.endFrame();
      return;
    }

    if (this.state === 'TITLE') {
      this.parallax.update(realDt * 0.25);
      if (this.input.consumeClick()) {
        const act = this.overlay.hitTest(this.input.mouseX, this.input.mouseY);
        if (act) this.handleOverlayAction(act);
      } else if (this.input.justPressed('confirm')) {
        this.handleOverlayAction({ type: 'start_stage', stageIndex: 0 });
      }
      this.input.endFrame();
      return;
    }

    if (this.state === 'PAUSED') {
      if (this.input.consumeClick()) {
        const act = this.overlay.hitTest(this.input.mouseX, this.input.mouseY);
        if (act) this.handleOverlayAction(act);
      } else if (this.input.justPressed('pause')) {
        this.handleOverlayAction({ type: 'resume' });
      } else if (this.input.justPressed('restart')) {
        this.handleOverlayAction({ type: 'restart_stage' });
      } else if (this.input.justPressed('confirm')) {
        this.handleOverlayAction({ type: 'to_title' });
      }
      this.input.endFrame();
      return;
    }

    if (this.state === 'LEVEL_CLEAR') {
      this.particles.update(realDt * 0.2, realDt);
      if (this.input.consumeClick()) {
        const act = this.overlay.hitTest(this.input.mouseX, this.input.mouseY);
        if (act) this.handleOverlayAction(act);
      } else if (this.input.justPressed('confirm')) {
        this.handleOverlayAction({ type: 'next_stage' });
      }
      this.input.endFrame();
      return;
    }

    if (this.state === 'REPLAY') {
      // 1. 支持鼠标点击并按住拖动进度条精准定位每一帧！
      if (this.scrubbingReplay) {
        if (this.input.isMouseLeftDown()) {
          const barRatio = (this.input.mouseX - 12) / (GAME_WIDTH - 24);
          this.replay.seekToProgress(barRatio);
        } else {
          this.scrubbingReplay = false;
          this.replay.paused = this.wasPausedBeforeScrub;
        }
      } else if (this.input.consumeClick()) {
        const barRatio = this.overlay.hitTestReplayBar(this.input.mouseX, this.input.mouseY);
        if (barRatio !== null) {
          this.wasPausedBeforeScrub = this.replay.paused;
          this.replay.paused = true;
          this.scrubbingReplay = true;
          this.replay.seekToProgress(barRatio);
        } else {
          const act = this.overlay.hitTest(this.input.mouseX, this.input.mouseY);
          if (act) this.handleOverlayAction(act);
        }
      } else if (this.input.justPressed('restart')) {
        this.handleOverlayAction({ type: 'replay_restart' });
      } else if (this.input.justPressed('left')) {
        this.handleOverlayAction({ type: 'replay_speed_delta', delta: -0.1 });
      } else if (this.input.justPressed('right')) {
        this.handleOverlayAction({ type: 'replay_speed_delta', delta: 0.1 });
      } else if (this.input.justPressed('jump')) {
        this.handleOverlayAction({ type: 'replay_toggle_pause' });
      } else if (this.input.justPressed('pause')) {
        this.handleOverlayAction({ type: 'exit_replay' });
      }

      if (!this.scrubbingReplay) {
        this.replay.updatePlayback(realDt);
      }
      this.input.endFrame();
      return;
    }

    if (this.state === 'VICTORY') {
      this.victoryFireworkTimer -= realDt;
      if (this.victoryFireworkTimer <= 0) {
        this.victoryFireworkTimer = 0.55;
        this.particles.burst(
          this.camera.renderX + 45 + Math.random() * (GAME_WIDTH - 90),
          this.camera.renderY + 35 + Math.random() * 90,
          14,
          ['#ffd166', '#72efdd', '#ff4d6d', '#c77dff', '#ffffff'],
          35,
          115,
          90,
          0.35,
          0.85,
          2
        );
      }
      this.particles.update(realDt * 0.45, realDt);
      if (this.input.consumeClick()) {
        const act = this.overlay.hitTest(this.input.mouseX, this.input.mouseY);
        if (act) this.handleOverlayAction(act);
      } else if (this.input.justPressed('confirm')) {
        this.handleOverlayAction({ type: 'start_stage', stageIndex: 0 });
      }
      this.input.endFrame();
      return;
    }

    // ==================== PLAYING 状态 ====================
    if (
      this.input.justPressed('pause') ||
      (!this.input.isTouchMode &&
        this.hud.hitTestPause(this.input.mouseX, this.input.mouseY) &&
        this.input.consumeClick())
    ) {
      this.audio.playSfx('sfx_tap', 0.4);
      this.state = 'PAUSED';
      this.input.endFrame();
      return;
    }

    if (this.input.justPressed('restart')) {
      this.audio.playSfx('sfx_tap', 0.4);
      this.loadStage(this.stageIndex, false);
      this.input.endFrame();
      return;
    }

    this.input.updateBuffers(realDt);
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - realDt);
    if (this.deathFlashAlpha > 0) this.deathFlashAlpha = Math.max(0, this.deathFlashAlpha - realDt * 2.1);
    if (this.cyanFlashAlpha > 0) this.cyanFlashAlpha = Math.max(0, this.cyanFlashAlpha - realDt * 2.4);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - realDt);
      this.camera.update(realDt, this.player.centerX, this.player.centerY, this.player.facing);
      this.input.endFrame();
      return;
    }

    if (!this.player.alive) {
      this.deathRestartTimer -= realDt;
      this.player.update(
        realDt,
        1.0,
        this.input,
        this.tilemap,
        this.audio,
        this.particles,
        this.projectiles,
        this.camera.renderX,
        this.camera.renderY
      );
      this.particles.update(realDt * 0.35, realDt);
      this.camera.update(realDt, this.player.centerX, this.player.centerY, this.player.facing);
      if (this.deathRestartTimer <= 0) {
        this.loadStage(this.stageIndex, false);
      }
      this.input.endFrame();
      return;
    }

    this.elapsedSec += realDt;

    // 1. 方案 A：全统一输入驱动时间（手机触屏：魔剑/短弓/法杖均支持轻点自动锁敌 + 按住滑瞄，空手飞踢零延迟瞬发）
    this.input.touchAttackUsesWheel =
      this.player.activeSlot === 'bow' ||
      this.player.activeSlot === 'staff' ||
      (this.player.activeSlot === 'sword' && this.player.hasSword);
    const autoAimAngle = this.input.isTouchMode ? this.computeTouchAutoAimAngle() : null;
    this.player.update(
      realDt,
      this.timeScale,
      this.input,
      this.tilemap,
      this.audio,
      this.particles,
      this.projectiles,
      this.camera.renderX,
      this.camera.renderY,
      autoAimAngle
    );

    const targetScale =
      this.roomClearDelay > 0
        ? 0.1
        : this.player.isDrivingTime
          ? TIME_CFG.ACTIVE_SCALE
          : TIME_CFG.IDLE_SCALE;
    const scaleRate = targetScale > this.timeScale ? 45 : 32;
    this.timeScale += (targetScale - this.timeScale) * Math.min(1, realDt * scaleRate);
    const worldDt = realDt * this.timeScale;
    this.pendingReplayWorldDt += worldDt;

    // 2. 护眼平滑视觉权重
    if (!this.player.isDrivingTime && this.roomClearDelay <= 0) {
      this.idleHoldTimer += realDt;
    } else {
      this.idleHoldTimer = 0;
    }
    const targetVisualBlend = this.idleHoldTimer >= 0.11 ? 1.0 : 0.0;
    const blendRate = targetVisualBlend > this.slowVisualBlend ? 5.2 : 7.5;
    this.slowVisualBlend +=
      (targetVisualBlend - this.slowVisualBlend) * Math.min(1, realDt * blendRate);

    this.parallax.update(worldDt);
    this.tilemap.update(worldDt);

    // 3. 更新机关、大炮、敌人与弹幕
    for (const saw of this.saws) saw.update(worldDt);
    for (const pad of this.bouncePads) pad.update(realDt);
    for (const turret of this.turrets) {
      turret.update(worldDt, this.projectiles, this.particles, this.audio);
    }

    // 告知终极 Boss 当前场上存活的小怪数，杜绝重复召唤重叠 Bug！
    if (this.finalBoss && this.finalBoss.alive) {
      const minionsAlive = this.enemies.filter((e) => e !== this.finalBoss && e.alive).length;
      this.finalBoss.setActiveMinionCount(minionsAlive);
    }

    const newlySummoned: TacticalEnemy[] = [];
    for (const enemy of this.enemies) {
      enemy.update(
        worldDt,
        realDt,
        this.player,
        this.tilemap,
        this.particles,
        this.audio,
        this.projectiles,
        this.droppedWeapons
      );

      // 史莱姆死亡/落地自爆事件
      const exp = enemy.consumeExplosionEvent();
      if (exp) {
        this.triggerAreaExplosion(exp.x, exp.y, exp.radius, !enemy.isLaunched, '史莱姆自爆!');
      }

      const summonReq = enemy.consumeSummonRequest();
      if (summonReq) {
        for (const s of summonReq) {
          const unit =
            s.kind === 'archer'
              ? new Archer(s.x, s.y)
              : s.kind === 'slime'
                ? new ExplosiveSlime(s.x, s.y)
                : new ShieldBearer(s.x, s.y);
          newlySummoned.push(unit);
          this.particles.spawnLightning(s.x + 8, s.y + 16);
        }
      }
    }
    if (newlySummoned.length > 0) {
      this.enemies.push(...newlySummoned);
    }
    this.enemies = this.enemies.filter((e) => !e.removing);

    for (const proj of this.projectiles) {
      proj.update(worldDt, this.tilemap, this.particles, this.audio, this.droppedWeapons);
    }
    this.projectiles = this.projectiles.filter((p) => p.alive);

    for (const dw of this.droppedWeapons) {
      dw.update(realDt);
    }

    // 4. 战斗与场景交互判定
    this.resolveCombatInteractions();

    // 5. 清关与通关回放触发
    if (this.finalBoss && !this.finalBoss.alive && this.roomClearDelay <= 0) {
      for (const e of this.enemies) {
        if (e !== this.finalBoss && e.alive) {
          e.kill(0, this.particles, this.audio, []);
          this.totalKills++;
        }
      }
      this.projectiles.length = 0;
      this.roomClearDelay = 0.85;
      this.cyanFlashAlpha = 0.6;
      this.camera.addShake(0.75);
      this.audio.stopBgm();
      this.audio.playVictoryFanfare();
      this.bannerText = 'OVERLORD VANQUISHED!';
      this.bannerSub = '荆棘魔君陨落 · 王座归于寂静';
      this.bannerTimer = 1.4;
    }

    const aliveEnemies = this.enemies.filter((e) => e.alive).length;
    if (aliveEnemies === 0) {
      if (this.roomClearDelay <= 0) {
        this.roomClearDelay = 0.5;
        this.audio.playVictoryFanfare();
      } else {
        this.roomClearDelay -= realDt;
        if (this.roomClearDelay <= 0) {
          // 每关通关后先进入过关/结算选项页，由玩家自由决定直接下一关还是 1.0× 回放本关！
          if (this.stageIndex < LEVELS.length - 1) {
            this.state = 'LEVEL_CLEAR';
          } else {
            this.state = 'VICTORY';
            this.victoryFireworkTimer = 0.1;
          }
        }
      }
    }

    this.particles.update(worldDt, realDt);
    this.camera.update(realDt, this.player.centerX, this.player.centerY, this.player.facing);
    this.input.endFrame();
  }

  private resolveCombatInteractions(): void {
    const pRect = this.player.rect;
    const pGraze = this.player.grazeRect;

    // A. 魔剑左键：面朝方向挥砍斩杀 + 精准朝鼠标/触屏目标方向弹反
    const slash = this.player.getActiveSlash();
    if (slash) {
      for (const proj of this.projectiles) {
        if (!proj.alive || !proj.isDeflectable) continue;
        const dx = proj.centerX - slash.centerX;
        const dy = proj.centerY - slash.centerY;
        const dist = Math.hypot(dx, dy);
        if (dist <= slash.deflectRadius) {
          const toProjAngle = Math.atan2(dy, dx);
          const diff = Math.abs(
            Math.atan2(Math.sin(toProjAngle - slash.angle), Math.cos(toProjAngle - slash.angle))
          );
          if (dist <= 16 || diff <= 1.48) {
            proj.deflect(this.getDeflectAngle());
            this.deflects++;
            this.hitstopTimer = 0.068;
            this.camera.addShake(0.42);
            this.audio.playDeflect();
            this.particles.spawnDeflectSpark(proj.centerX, proj.centerY);
          }
        }
      }

      for (let i = 0; i < this.enemies.length; i++) {
        const enemy = this.enemies[i];
        if (!enemy.alive) continue;
        const hitKey = `${slash.attackId}:${i}`;
        if (this.slashHitIds.has(hitKey)) continue;

        const dx = enemy.centerX - slash.centerX;
        const dy = enemy.centerY - slash.centerY;
        const dist = Math.hypot(dx, dy);
        if (dist <= slash.reach + (enemy.isBoss ? 14 : 8)) {
          const toEnemyAngle = Math.atan2(dy, dx);
          const diff = Math.abs(
            Math.atan2(Math.sin(toEnemyAngle - slash.angle), Math.cos(toEnemyAngle - slash.angle))
          );
          if (dist <= 16 || diff <= 1.25) {
            this.slashHitIds.add(hitKey);
            if (enemy.hasMagicShield()) {
              if (enemy instanceof ThornOverlord) enemy.triggerMagicShieldClang();
              this.audio.playClang();
              this.particles.spawnClangSpark(
                (enemy.centerX + this.player.centerX) / 2,
                enemy.centerY
              );
              this.particles.spawnText('弹反大球破盾!', enemy.centerX, enemy.y - 12, '#ff8fab', 0.8);
              this.player.vx = (this.player.centerX < enemy.centerX ? -1 : 1) * 95;
              this.hitstopTimer = 0.04;
              this.camera.addShake(0.24);
            } else if (enemy.isShieldBlocking(this.player.centerX)) {
              if (enemy instanceof ShieldBearer) enemy.triggerShieldClang();
              this.audio.playClang();
              this.particles.spawnClangSpark(
                (enemy.centerX + this.player.centerX) / 2,
                enemy.centerY
              );
              this.player.vx = (this.player.centerX < enemy.centerX ? -1 : 1) * 85;
              this.hitstopTimer = 0.038;
              this.camera.addShake(0.22);
            } else {
              const label = enemy.kind === 'shield' && !enemy.isStunned ? '绕后背刺!' : '';
              const killed = enemy.damage(
                1,
                Math.cos(slash.angle) * 145,
                this.particles,
                this.audio,
                this.droppedWeapons,
                label
              );
              if (killed) this.totalKills++;
              this.hitstopTimer = 0.055;
              this.camera.addShake(0.36);
            }
          }
        }
      }
    }

    // B. 空手飞踢判定（踹飞敌人当活体盾牌或踢进尖刺/锯轮）
    const kick = this.player.getActiveKick();
    if (kick && this.lastKickHitId !== kick.attackId) {
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        if (rectsOverlap(kick.rect, enemy.rect)) {
          this.lastKickHitId = kick.attackId;
          if (enemy.hasMagicShield()) {
            if (enemy instanceof ThornOverlord) enemy.triggerMagicShieldClang();
            this.audio.playClang();
            this.particles.spawnClangSpark(enemy.centerX, enemy.centerY);
            this.player.vx = -kick.dir * 85;
          } else {
            enemy.applyKickLaunch(kick.dir, this.particles, this.audio);
            this.player.vx = -kick.dir * 45;
          }
          this.hitstopTimer = 0.052;
          this.camera.addShake(0.34);
          break;
        }
      }
    }

    // C. 被踹飞敌人撞陷阱 / 锯轮 / 撞击其他敌人
    for (const enemy of this.enemies) {
      if (!enemy.alive || !enemy.isLaunched) continue;
      for (const sp of this.spikes) {
        if (rectsOverlap(enemy.rect, sp.rect)) {
          enemy.kill(0, this.particles, this.audio, this.droppedWeapons, '陷阱穿刺!');
          this.totalKills++;
          this.hitstopTimer = 0.055;
          this.camera.addShake(0.4);
          break;
        }
      }
      if (!enemy.alive) continue;
      for (const saw of this.saws) {
        if (rectsOverlap(enemy.rect, saw.rect)) {
          enemy.kill(0, this.particles, this.audio, this.droppedWeapons, '锯轮绞杀!');
          this.totalKills++;
          this.hitstopTimer = 0.055;
          this.camera.addShake(0.45);
          break;
        }
      }
      if (!enemy.alive) continue;
      for (const other of this.enemies) {
        if (other === enemy || !other.alive || other.hasMagicShield()) continue;
        if (rectsOverlap(enemy.rect, other.rect)) {
          const killed = other.damage(
            1,
            enemy.vx * 0.6,
            this.particles,
            this.audio,
            this.droppedWeapons,
            '撞击破杀!'
          );
          if (killed) this.totalKills++;
          // 若飞出去的是史莱姆，撞到敌人瞬间连环自爆！
          if (enemy.kind === 'slime') {
            enemy.kill(0, this.particles, this.audio, this.droppedWeapons, '活体自爆!');
            this.totalKills++;
          }
          this.hitstopTimer = 0.05;
          this.camera.addShake(0.35);
        }
      }
    }

    // D. 投射物判定（终极 Boss 破盾统一固定扣 1 血防飘忽 + 踹怪挡箭 + 擦弹！）
    for (const proj of this.projectiles) {
      if (!proj.alive) continue;

      if (proj.fromPlayer) {
        for (const enemy of this.enemies) {
          if (!enemy.alive || !rectsOverlap(proj.rect, enemy.rect)) continue;

          if (enemy.hasMagicShield()) {
            if (proj.kind === 'mega_orb' || proj.kind === 'fireball') {
              proj.alive = false;
              this.particles.spawnFireballExplosion(proj.centerX, proj.centerY);
              // 修复 Bug 1：先固定扣 1 血，再调用 breakMagicShield 赋予 0.45s 保护帧，确保同波多弹反稳定只扣 1 血！
              const killed = enemy.damage(
                1,
                proj.vx * 0.2,
                this.particles,
                this.audio,
                this.droppedWeapons,
                '破盾重击!'
              );
              if (killed) {
                this.totalKills++;
              } else {
                enemy.breakMagicShield(this.particles, this.audio);
              }
              this.hitstopTimer = 0.095;
              this.camera.addShake(0.65);
            } else {
              if (enemy instanceof ThornOverlord) enemy.triggerMagicShieldClang();
              this.audio.playClang();
              this.particles.spawnClangSpark(proj.centerX, proj.centerY);
              if (proj.kind === 'thrown_sword') {
                proj.stickSwordIntoWorld(this.droppedWeapons, -Math.PI * 0.3);
              } else {
                proj.alive = false;
              }
            }
            break;
          }

          if (proj.kind === 'thrown_weapon') {
            proj.alive = false;
            enemy.applyStun(2.2, this.particles, this.audio);
            this.hitstopTimer = 0.04;
            this.camera.addShake(0.24);
            break;
          }

          if (proj.kind === 'fireball' || proj.kind === 'mega_orb') {
            proj.alive = false;
            this.particles.spawnFireballExplosion(proj.centerX, proj.centerY);
            // 终极 Boss 统一 1 血稳控伤害；第 2 关战斧领主保持火球 2 血重创
            const dmg = enemy.kind === 'warlord' ? 2 : 1;
            const killed = enemy.damage(
              dmg,
              proj.vx * 0.45,
              this.particles,
              this.audio,
              this.droppedWeapons,
              proj.deflected ? '弹反重创!' : '火球爆破!'
            );
            if (killed) this.totalKills++;
            this.hitstopTimer = 0.068;
            this.camera.addShake(0.48);
            break;
          }

          if (enemy.isShieldBlocking(proj.centerX)) {
            if (enemy instanceof ShieldBearer) enemy.triggerShieldClang();
            this.audio.playClang();
            this.particles.spawnClangSpark(proj.centerX, proj.centerY);
            this.camera.addShake(0.2);
            if (proj.kind === 'thrown_sword') {
              proj.stickSwordIntoWorld(this.droppedWeapons, -Math.PI * 0.3);
            } else {
              proj.alive = false;
            }
            break;
          }

          if (proj.kind === 'thrown_sword') {
            const killed = enemy.damage(
              1,
              proj.vx * 0.35,
              this.particles,
              this.audio,
              this.droppedWeapons,
              '飞剑穿心!'
            );
            if (killed) {
              this.swordThrowKills++;
              this.totalKills++;
            }
            if (enemy.isBoss) {
              proj.stickSwordIntoWorld(this.droppedWeapons, -Math.PI * 0.25);
            }
            this.hitstopTimer = 0.055;
            this.camera.addShake(0.38);
            if (!proj.alive) break;
          } else {
            proj.alive = false;
            const killed = enemy.damage(
              1,
              proj.vx * 0.4,
              this.particles,
              this.audio,
              this.droppedWeapons,
              proj.deflected ? '弹反一击!' : ''
            );
            if (killed) this.totalKills++;
            this.hitstopTimer = 0.05;
            this.camera.addShake(0.32);
            break;
          }
        }
      } else {
        // 踹怪挡箭
        let intercepted = false;
        for (const enemy of this.enemies) {
          if (!enemy.alive || !enemy.isLaunched) continue;
          if (rectsOverlap(proj.rect, enemy.rect)) {
            intercepted = true;
            if (proj.kind === 'fireball' || proj.kind === 'mega_orb') {
              this.particles.spawnFireballExplosion(proj.centerX, proj.centerY);
            }
            proj.alive = false;
            const killed = enemy.damage(
              1,
              proj.vx * 0.4,
              this.particles,
              this.audio,
              this.droppedWeapons,
              '肉盾挡箭!'
            );
            if (killed) this.totalKills++;
            this.meatShieldBlocks++;
            this.hitstopTimer = 0.06;
            this.camera.addShake(0.38);
            break;
          }
        }
        if (intercepted) continue;

        if (rectsOverlap(proj.rect, pRect)) {
          if (this.player.isInvulnerable) {
            if (!proj.grazed) {
              proj.grazed = true;
              this.grazes++;
              this.player.refreshDashCooldown();
              this.hitstopTimer = Math.max(this.hitstopTimer, 0.048);
              this.audio.playGraze();
              this.particles.spawnGrazeSpark(this.player.centerX, this.player.centerY);
            }
          } else {
            if (proj.kind === 'fireball' || proj.kind === 'mega_orb') {
              this.particles.spawnFireballExplosion(proj.centerX, proj.centerY);
            }
            proj.alive = false;
            this.triggerPlayerDeath();
            return;
          }
        } else if (!proj.grazed && rectsOverlap(proj.rect, pGraze)) {
          proj.grazed = true;
          this.grazes++;
          this.player.refreshDashCooldown();
          this.hitstopTimer = Math.max(this.hitstopTimer, 0.048);
          this.audio.playGraze();
          this.particles.spawnGrazeSpark(
            (this.player.centerX + proj.centerX) / 2,
            (this.player.centerY + proj.centerY) / 2
          );
        }
      }
    }

    // E. 终极 Boss 全屏红激光 + 怪物近战扑咬/俯冲/挥斧判定
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const beam = enemy.getActiveLaserBeam();
      if (beam) {
        const d = pointToSegmentDist(
          this.player.centerX,
          this.player.centerY,
          beam.x0,
          beam.y0,
          beam.x1,
          beam.y1
        );
        if (d <= beam.halfWidth + 5) {
          if (this.player.isInvulnerable) {
            if (!beam.grazed) {
              beam.grazed = true;
              this.grazes++;
              this.player.refreshDashCooldown();
              this.hitstopTimer = Math.max(this.hitstopTimer, 0.048);
              this.audio.playGraze();
              this.particles.spawnGrazeSpark(this.player.centerX, this.player.centerY);
            }
          } else {
            this.triggerPlayerDeath();
            return;
          }
        }
      }

      const melee = enemy.getActiveMeleeHitbox();
      if (melee && rectsOverlap(melee, pRect) && !this.player.isInvulnerable) {
        this.triggerPlayerDeath();
        return;
      }
    }

    // F. 尖刺、冰刺、锯轮、岩浆判定
    for (const sp of this.spikes) {
      if (rectsOverlap(sp.rect, pRect) && !this.player.isInvulnerable) {
        this.triggerPlayerDeath();
        return;
      }
    }
    for (const saw of this.saws) {
      if (rectsOverlap(saw.rect, pRect) && !this.player.isInvulnerable) {
        this.triggerPlayerDeath();
        return;
      }
    }
    if (this.tilemap.isLavaAtRect(pRect) || this.player.y > this.tilemap.height + 8) {
      this.triggerPlayerDeath();
      return;
    }

    // G. 弹跳弹簧垫
    for (const pad of this.bouncePads) {
      if (this.player.vy >= -20 && rectsOverlap(pad.rect, pRect)) {
        pad.trigger();
        this.player.applyBounce(-368, this.audio, this.particles);
      }
    }

    // H. 自动拾取插地魔剑与敌人掉落的短弓/法杖
    for (const dw of this.droppedWeapons) {
      if (dw.picked) continue;
      if (rectsOverlap(pRect, dw.rect)) {
        dw.picked = true;
        this.player.pickupWeapon(dw.kind, dw.ammo, this.audio, this.particles);
        if (dw.isAltarSword) {
          this.cyanFlashAlpha = 0.55;
          this.hitstopTimer = 0.085;
          this.camera.addShake(0.45);
          this.audio.playDeflect();
          this.particles.burst(
            dw.x,
            dw.y,
            24,
            ['#ffffff', '#72efdd', '#4cc9f0', '#ffe66d'],
            50,
            165,
            80,
            0.22,
            0.52,
            2
          );
          this.bannerText = 'SWORD RECLAIMED!';
          this.bannerSub = '魔剑归位 · 回头全清反杀!';
          this.bannerTimer = 1.9;
        }
      }
    }
    this.droppedWeapons = this.droppedWeapons.filter((d) => !d.picked);
  }

  /** 手机触屏智能辅助瞄准：自动锁定全屏视野内最近存活敌人/Boss，方便弹反、射箭与投剑 */
  private computeTouchAutoAimAngle(): number | null {
    let bestAngle: number | null = null;
    let bestScore = Infinity;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.centerX - this.player.centerX;
      const dy = enemy.centerY - this.player.centerY;
      const dist = Math.hypot(dx, dy);
      if (dist > 420) continue;
      const sameDirBonus = dx * this.player.facing >= -12 ? 0.8 : 1.2;
      const bossBonus = enemy.isBoss ? 0.65 : 1.0;
      const score = dist * sameDirBonus * bossBonus;
      if (score < bestScore) {
        bestScore = score;
        bestAngle = Math.atan2(dy, dx);
      }
    }
    return bestAngle;
  }

  /** 计算魔剑弹反的反弹角度：PC 随鼠标；手机端滑瞄/点画布按所指方向，纯轻点则沿面朝方向水平反弹 */
  private getDeflectAngle(): number {
    if (!this.input.isTouchMode) {
      return this.player.aimAngle;
    }
    if (this.input.wheelAimHoldTimer > 0 || this.input.touchAimTimer > 0) {
      return this.player.aimAngle;
    }
    return this.player.facing > 0 ? 0 : Math.PI;
  }

  /** 同步移动端右手扇形轮盘的动态按钮文案、样式与冷却态 */
  private syncTouchControlsUi(): void {
    if (!this.input.isTouchMode || !this.player) return;

    const slot = this.player.activeSlot;
    const hasSword = this.player.hasSword;
    const hasAlt = this.player.hasBow || this.player.hasStaff;
    const dashCd = this.player.dashCooldownRatio < 0.99;
    const key = `${slot}:${hasSword ? 1 : 0}:${hasAlt ? 1 : 0}:${dashCd ? 1 : 0}`;
    if (key === this.lastTouchUiKey) return;
    this.lastTouchUiKey = key;

    if (this.touchAtkBtn && this.touchAtkIcon && this.touchAtkLabel) {
      this.touchAtkBtn.classList.remove('mode-kick', 'mode-bow', 'mode-staff');
      if (slot === 'bow') {
        this.touchAtkBtn.classList.add('mode-bow');
        this.touchAtkIcon.textContent = '➶';
        this.touchAtkLabel.textContent = '射箭';
        if (this.touchAtkSub) this.touchAtkSub.textContent = '滑瞄';
      } else if (slot === 'staff') {
        this.touchAtkBtn.classList.add('mode-staff');
        this.touchAtkIcon.textContent = '🔥';
        this.touchAtkLabel.textContent = '火球';
        if (this.touchAtkSub) this.touchAtkSub.textContent = '滑瞄';
      } else if (hasSword) {
        this.touchAtkIcon.textContent = '⚔';
        this.touchAtkLabel.textContent = '斩';
        if (this.touchAtkSub) this.touchAtkSub.textContent = '滑瞄弹反';
      } else {
        this.touchAtkBtn.classList.add('mode-kick');
        this.touchAtkIcon.textContent = '⚡';
        this.touchAtkLabel.textContent = '飞踢';
        if (this.touchAtkSub) this.touchAtkSub.textContent = '';
      }
    }

    if (this.touchThrowLabel) {
      this.touchThrowLabel.textContent =
        slot === 'bow' ? '扔弓' : slot === 'staff' ? '扔杖' : '扔剑';
    }
    if (this.touchDashBtn) {
      this.touchDashBtn.classList.toggle('on-cooldown', dashCd);
    }
    if (this.touchCycleBtn) {
      this.touchCycleBtn.classList.toggle('has-alt', hasAlt);
    }
  }

  private getSwordIndicatorDir(camX: number): -1 | 0 | 1 {
    if (this.player.hasSword) return 0;
    const sword = this.droppedWeapons.find((d) => d.kind === 'sword' && !d.picked);
    if (!sword) return 0;
    if (sword.x > camX + GAME_WIDTH - 12) return 1;
    if (sword.x < camX + 12) return -1;
    return 0;
  }

  private getSummary(): RunSummary {
    return {
      elapsedSec: this.elapsedSec,
      deaths: this.deaths,
      deflects: this.deflects,
      grazes: this.grazes,
      swordThrowKills: this.swordThrowKills,
      meatShieldBlocks: this.meatShieldBlocks,
      kills: this.totalKills,
    };
  }

  /**
   * 统一场景渲染通道
   * @param blend 时停灰暗滤镜权重（实机游玩使用 slowVisualBlend；录制回放时固定传 0 保证全程恒定全彩零闪烁）
   * @param includeScreenFlash 是否绘制全屏闪光（回放录制时关闭，画面更纯净）
   */
  private renderScenePass(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    blend: number,
    includeScreenFlash: boolean
  ): void {
    ctx.imageSmoothingEnabled = false;
    ctx.filter = 'none';
    ctx.clearRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    // Pass 1：环境层
    ctx.save();
    if (blend > 0.02) {
      const gray = Math.round(blend * 68);
      const bright = Math.round(100 - blend * 14);
      ctx.filter = `grayscale(${gray}%) brightness(${bright}%)`;
    }
    this.parallax.render(ctx, this.assets, camX);
    this.tilemap.renderDecorations(ctx, this.assets, camX, camY, GAME_WIDTH);
    this.tilemap.render(ctx, this.assets, camX, camY, GAME_WIDTH, GAME_HEIGHT);
    ctx.restore();

    if (blend > 0.02) {
      ctx.fillStyle = `rgba(18, 30, 56, ${(blend * 0.13).toFixed(3)})`;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    }

    // Pass 2：高对比战术高亮层
    ctx.filter = 'none';

    for (const sp of this.spikes) sp.render(ctx, this.assets, camX, camY);
    for (const pad of this.bouncePads) pad.render(ctx, this.assets, camX, camY);
    for (const saw of this.saws) saw.render(ctx, this.assets, camX, camY);
    for (const turret of this.turrets) turret.render(ctx, this.assets, camX, camY);
    for (const enemy of this.enemies) enemy.renderSightline(ctx, camX, camY);
    for (const dw of this.droppedWeapons) dw.render(ctx, camX, camY);

    this.particles.renderGhosts(ctx, this.assets, camX, camY);
    for (const enemy of this.enemies) enemy.render(ctx, this.assets, camX, camY);
    this.player.render(ctx, this.assets, camX, camY);
    for (const proj of this.projectiles) proj.render(ctx, this.assets, camX, camY);
    this.particles.renderForeground(ctx, this.assets, camX, camY);

    // 手机轮盘拖动瞄准时，绘制王者荣耀风格虚线瞄准指示线（仅实机绘制，不进回放）
    if (includeScreenFlash && this.input.wheelAimActive && this.player.alive) {
      const px = this.player.centerX - camX;
      const py = this.player.centerY - camY;
      const ang = this.input.wheelAimAngle;
      const len = 108;
      const ex = px + Math.cos(ang) * len;
      const ey = py + Math.sin(ang) * len;
      ctx.save();
      ctx.strokeStyle = this.input.wheelAimColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(ang) * 10, py + Math.sin(ang) * 10);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex, ey, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (includeScreenFlash) {
      if (this.deathFlashAlpha > 0.01) {
        ctx.fillStyle = `rgba(255, 24, 58, ${this.deathFlashAlpha})`;
        ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      }
      if (this.cyanFlashAlpha > 0.01) {
        ctx.fillStyle = `rgba(114, 239, 221, ${this.cyanFlashAlpha})`;
        ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
      }
    }
  }

  private render(): void {
    document.body.classList.toggle('in-play', this.state === 'PLAYING');
    if (this.state === 'PLAYING') {
      this.syncTouchControlsUi();
    }
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.filter = 'none';
    ctx.clearRect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    this.ui.clear();

    const mx = this.input.mouseX;
    const my = this.input.mouseY;

    if (this.state === 'LOADING') {
      this.overlay.render(
        this.ui,
        this.state,
        null,
        this.assets.progress,
        this.getSummary(),
        '',
        mx,
        my
      );
      return;
    }

    if (this.state === 'TITLE') {
      ctx.save();
      ctx.filter = 'grayscale(65%) brightness(78%)';
      this.parallax.render(ctx, this.assets, performance.now() * 0.01);
      ctx.restore();
      this.overlay.render(this.ui, this.state, this.assets, 1, this.getSummary(), '', mx, my);
      return;
    }

    if (this.state === 'REPLAY') {
      this.replay.renderCurrentFrame(ctx);
      this.overlay.render(this.ui, this.state, this.assets, 1, this.getSummary(), '', mx, my, {
        progress: this.replay.progress,
        playTime: this.replay.playTime,
        durationSec: this.replay.durationSec,
        speed: this.replay.playbackSpeed,
        paused: this.replay.paused,
        finished: this.replay.finished,
        stageLabel: this.replay.label || this.levelCfg.subtitle,
        hasReplay: this.replay.hasReplay,
        fromFinalStage: this.replayReturnState === 'VICTORY',
      });
      return;
    }

    const camX = this.camera.renderX;
    const camY = this.camera.renderY;
    const blend = this.slowVisualBlend;

    this.renderScenePass(ctx, camX, camY, blend, true);

    // Pass 3：高清 DPR UI 层
    for (const dw of this.droppedWeapons) {
      dw.renderLabel(this.ui, camX, camY, blend > 0.35 || dw.kind === 'sword');
    }
    this.particles.renderTexts(this.ui, camX, camY);

    const aliveCount = this.enemies.filter((e) => e.alive).length;
    const stageTip = this.input.isTouchMode
      ? this.levelCfg.tip
          .replace(/按 S /g, '摇杆下拉')
          .replace(/左键/g, '点/滑「斩」')
          .replace(/右键/g, '点/滑「扔剑」')
          .replace(/Shift /g, '「冲刺」')
      : this.levelCfg.tip;
    this.hud.render(this.ui, this.player, {
      stageIndex: this.stageIndex,
      stageTotal: LEVELS.length,
      stageSubtitle: this.levelCfg.subtitle,
      stageTip,
      enemiesLeft: aliveCount,
      timeScale: this.timeScale,
      slowVisualBlend: blend,
      deaths: this.deaths,
      deflects: this.deflects,
      grazes: this.grazes,
      muted: this.audio.isMuted(),
      bannerText: this.bannerText,
      bannerSub: this.bannerSub,
      bannerAlpha: Math.min(1, this.bannerTimer * 1.4),
      swordIndicatorDir: this.getSwordIndicatorDir(camX),
      finalBoss: this.finalBoss,
      isTouchMode: this.input.isTouchMode,
      mouseX: mx,
      mouseY: my,
    });

    if (this.state !== 'PLAYING') {
      const nextName = LEVELS[this.stageIndex + 1]?.subtitle ?? '';
      this.overlay.render(
        this.ui,
        this.state,
        this.assets,
        1,
        this.getSummary(),
        nextName,
        mx,
        my,
        {
          progress: this.replay.progress,
          playTime: this.replay.playTime,
          durationSec: this.replay.durationSec,
          speed: this.replay.playbackSpeed,
          paused: this.replay.paused,
          finished: this.replay.finished,
          stageLabel: this.replay.label || this.levelCfg.subtitle,
          hasReplay: this.replay.hasReplay,
          fromFinalStage: this.stageIndex === LEVELS.length - 1,
        }
      );
    }
  }

  public destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.input.destroy();
    this.audio.stopBgm();
  }
}

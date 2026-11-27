import { clamp, GAME_HEIGHT, GAME_WIDTH } from './Constants';

/**
 * 2D 横板摄像机
 * 支持平滑跟随、朝向前瞻、关卡边界钳制、Boss 战视野锁定与创伤值震动（Trauma Shake）
 */
export class Camera {
  public x = 0;
  public y = 0;
  public shakeX = 0;
  public shakeY = 0;

  private trauma = 0;
  private worldWidth = GAME_WIDTH;
  private worldHeight = GAME_HEIGHT;
  private lockMinX: number | null = null;
  private lockMaxX: number | null = null;

  public setWorldBounds(width: number, height: number): void {
    this.worldWidth = Math.max(GAME_WIDTH, width);
    this.worldHeight = Math.max(GAME_HEIGHT, height);
    this.clearArenaLock();
  }

  /** 进入关底精英/Boss 房间时锁定镜头水平范围 */
  public lockArena(minX: number, maxX: number): void {
    this.lockMinX = Math.max(0, minX);
    this.lockMaxX = Math.min(this.worldWidth - GAME_WIDTH, Math.max(minX, maxX - GAME_WIDTH));
  }

  public clearArenaLock(): void {
    this.lockMinX = null;
    this.lockMaxX = null;
  }

  public snapTo(targetX: number, targetY: number): void {
    const minX = this.lockMinX ?? 0;
    const maxX = this.lockMaxX ?? Math.max(0, this.worldWidth - GAME_WIDTH);
    this.x = clamp(targetX - GAME_WIDTH * 0.42, minX, maxX);
    this.y = clamp(targetY - GAME_HEIGHT * 0.56, 0, Math.max(0, this.worldHeight - GAME_HEIGHT));
  }

  /** 添加屏幕震动强度 (0 ~ 1) */
  public addShake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  public update(dt: number, targetX: number, targetY: number, facing: 1 | -1): void {
    const minX = this.lockMinX ?? 0;
    const maxX = this.lockMaxX ?? Math.max(0, this.worldWidth - GAME_WIDTH);

    const lookAhead = facing * 26;
    const desiredX = clamp(targetX + lookAhead - GAME_WIDTH * 0.48, minX, maxX);
    const desiredY = clamp(
      targetY - GAME_HEIGHT * 0.58,
      0,
      Math.max(0, this.worldHeight - GAME_HEIGHT)
    );

    const smoothX = 1 - Math.exp(-8.5 * dt);
    const smoothY = 1 - Math.exp(-6.5 * dt);
    this.x += (desiredX - this.x) * smoothX;
    this.y += (desiredY - this.y) * smoothY;

    // 创伤值平方衰减，产生干脆的微震手感
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - dt * 2.8);
      const mag = this.trauma * this.trauma * 7.5;
      this.shakeX = Math.round((Math.random() * 2 - 1) * mag);
      this.shakeY = Math.round((Math.random() * 2 - 1) * mag);
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
  }

  public get renderX(): number {
    return Math.round(this.x) + this.shakeX;
  }

  public get renderY(): number {
    return Math.round(this.y) + this.shakeY;
  }
}

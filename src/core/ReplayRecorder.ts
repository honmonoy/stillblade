import { clamp, GAME_HEIGHT, GAME_WIDTH } from './Constants';

export interface ReplayFrame {
  canvas: HTMLCanvasElement;
  /** 该帧对应的精确模拟世界时间戳（秒），保证 1.0× 播放与真实 1.0× 速度 100% 严格一致 */
  timestamp: number;
}

/**
 * 精确时间戳单关通关回放引擎
 * - 按模拟世界时间 (worldDt) 精确记录每一帧的 timestamp（30fps 采样，绝不因帧率误差或抽帧变快！）
 * - 支持任意进度条拖拽定位 (scrub)、暂停/继续，以及 0.1× ~ 2.0×（分度值 0.1×）精准变速播放
 */
export class ReplayRecorder {
  /** 30fps 精确采样（与 60Hz FIXED_DT 严格 2:1 对齐，零浮点偏差！） */
  private readonly sampleInterval = 1 / 30;
  private readonly maxFrames = 750; // 最多完整记录单关 25 秒实时动作世界时间（绝不抽帧加速！）

  private frames: ReplayFrame[] = [];
  private stageLabel = '';
  private worldTime = 0;
  private nextSampleTime = 0;

  // 播放器状态
  public playTime = 0;
  public playbackSpeed = 1.0;
  public paused = false;
  public finished = false;

  /** 进入关卡或阵亡重开时清空当前关录制 */
  public resetStage(label = ''): void {
    this.frames = [];
    this.stageLabel = label;
    this.worldTime = 0;
    this.nextSampleTime = 0;
    this.playTime = 0;
    this.paused = false;
    this.finished = false;
  }

  /**
   * 按精确 worldDt 判定是否到达下一采样点；
   * 仅在确实需要抓帧时调用 renderCleanFrame 绘制“无时停灰暗滤镜”的纯净全彩画面，彻底杜绝回放闪烁！
   */
  public recordWithRenderer(
    worldDt: number,
    stageLabel: string,
    renderCleanFrame: (ctx: CanvasRenderingContext2D) => void
  ): void {
    if (worldDt <= 0) return;
    this.stageLabel = stageLabel;
    this.worldTime += worldDt;

    if (this.frames.length > 0 && this.worldTime < this.nextSampleTime) {
      return;
    }
    this.nextSampleTime = this.worldTime + this.sampleInterval;

    if (this.frames.length >= this.maxFrames) {
      this.frames.shift();
      const base = this.frames[0]?.timestamp ?? 0;
      if (base > 0) {
        for (const f of this.frames) f.timestamp -= base;
        this.worldTime -= base;
        this.nextSampleTime -= base;
      }
    }

    const snap = document.createElement('canvas');
    snap.width = GAME_WIDTH;
    snap.height = GAME_HEIGHT;
    const sctx = snap.getContext('2d');
    if (sctx) {
      sctx.imageSmoothingEnabled = false;
      renderCleanFrame(sctx);
      this.frames.push({ canvas: snap, timestamp: this.worldTime });
    }
  }

  public get hasReplay(): boolean {
    return this.frames.length >= 2;
  }

  public get label(): string {
    return this.stageLabel;
  }

  public get durationSec(): number {
    if (this.frames.length === 0) return 0;
    return this.frames[this.frames.length - 1].timestamp;
  }

  public get progress(): number {
    const dur = this.durationSec;
    if (dur <= 0.001) return 1;
    return clamp(this.playTime / dur, 0, 1);
  }

  /** 启动回放（重置为 1.0× 精准原速从头播放） */
  public startPlayback(resetSpeed = true): void {
    this.playTime = 0;
    this.paused = false;
    this.finished = this.frames.length === 0;
    if (resetSpeed) {
      this.playbackSpeed = 1.0;
    }
  }

  /** 按 0.1× 分度值调整倍速（0.1× ~ 2.0×，精确消除浮点尾数） */
  public adjustSpeed(delta: number): void {
    const stepped = Math.round((this.playbackSpeed + delta) * 10) / 10;
    this.playbackSpeed = clamp(stepped, 0.1, 2.0);
  }

  public setSpeed(speed: number): void {
    this.playbackSpeed = clamp(Math.round(speed * 10) / 10, 0.1, 2.0);
  }

  public togglePause(): void {
    if (this.finished) {
      this.playTime = 0;
      this.finished = false;
      this.paused = false;
    } else {
      this.paused = !this.paused;
    }
  }

  /** 进度条拖拽/点击定位 (ratio ∈ [0, 1]) */
  public seekToProgress(ratio: number): void {
    const dur = this.durationSec;
    this.playTime = clamp(ratio, 0, 1) * dur;
    this.finished = this.playTime >= dur && dur > 0;
  }

  /** 按精确时间戳推进播放（严格 realDt * playbackSpeed，绝不偏快！） */
  public updatePlayback(realDt: number): void {
    if (this.paused || this.finished || this.frames.length === 0) return;
    const dur = this.durationSec;
    this.playTime += realDt * this.playbackSpeed;
    if (this.playTime >= dur) {
      this.playTime = dur;
      this.finished = true;
    }
  }

  /** 二分查找与当前 playTime 最匹配的历史帧并绘制 */
  public renderCurrentFrame(ctx: CanvasRenderingContext2D): void {
    if (this.frames.length === 0) return;

    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.frames[mid].timestamp <= this.playTime) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.frames[lo].canvas, 0, 0);
  }
}

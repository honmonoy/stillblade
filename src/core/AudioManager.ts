import { AUDIO_MANIFEST, type AudioKey } from './AssetLoader';

/**
 * 混合音频引擎
 * 1. 优先播放现有高质量 MP3/WAV BGM 与 SFX
 * 2. 结合 Web Audio API 实时合成冲刺破风、连击高音、落地轻响、受击重音、警报提示与胜败旋律
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private muted = false;
  private currentBgmKey: AudioKey | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private readonly sfxPool = new Map<AudioKey, HTMLAudioElement[]>();
  private unlocked = false;

  constructor() {
    this.preloadSfx();
  }

  private preloadSfx(): void {
    const sfxKeys: AudioKey[] = [
      'sfx_sword',
      'sfx_jump',
      'sfx_hurt',
      'sfx_coin',
      'sfx_powerup',
      'sfx_explosion',
      'sfx_tap',
      'sfx_shoot',
    ];
    for (const key of sfxKeys) {
      const pool: HTMLAudioElement[] = [];
      for (let i = 0; i < 3; i++) {
        const audio = new Audio(AUDIO_MANIFEST[key]);
        audio.preload = 'auto';
        pool.push(audio);
      }
      this.sfxPool.set(key, pool);
    }
  }

  /** 在首次用户交互时解锁浏览器音频上下文 */
  public unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && !this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.bgmAudio && !this.muted && this.bgmAudio.paused) {
        void this.bgmAudio.play().catch(() => {});
      }
    } catch {
      // 忽略浏览器静音策略异常
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.bgmAudio) {
      this.bgmAudio.muted = this.muted;
      if (!this.muted && this.bgmAudio.paused && this.unlocked) {
        void this.bgmAudio.play().catch(() => {});
      }
    }
    if (!this.muted) {
      this.playSfx('sfx_tap', 0.4);
    }
    return this.muted;
  }

  /** 切换背景音乐（同曲不重复重启） */
  public playBgm(key: AudioKey, volume = 0.28): void {
    if (this.currentBgmKey === key && this.bgmAudio) {
      this.bgmAudio.volume = volume;
      this.bgmAudio.muted = this.muted;
      if (!this.muted && this.bgmAudio.paused && this.unlocked) {
        void this.bgmAudio.play().catch(() => {});
      }
      return;
    }

    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.currentTime = 0;
    }

    const bgm = new Audio(AUDIO_MANIFEST[key]);
    bgm.loop = true;
    bgm.volume = volume;
    bgm.muted = this.muted;
    this.bgmAudio = bgm;
    this.currentBgmKey = key;

    if (this.unlocked && !this.muted) {
      void bgm.play().catch(() => {});
    }
  }

  public stopBgm(): void {
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.currentTime = 0;
    }
    this.currentBgmKey = null;
  }

  public playSfx(key: AudioKey, volume = 0.45, playbackRate = 1.0): void {
    if (this.muted || !this.unlocked) return;
    const pool = this.sfxPool.get(key);
    if (!pool) return;
    const el = pool.find((a) => a.paused || a.ended) ?? pool[0];
    try {
      el.currentTime = 0;
      el.volume = Math.max(0, Math.min(1, volume));
      el.playbackRate = playbackRate;
      void el.play().catch(() => {});
    } catch {
      // 忽略并发播放异常
    }
  }

  // ================= Web Audio API 复古 8-bit 补充合成 =================

  private ensureSynth(): AudioContext | null {
    if (this.muted || !this.unlocked) return null;
    if (!this.ctx) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** 冲刺破风音效（滤波噪声 + 三角波下滑） */
  public playDash(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. 破风噪声
    const bufferSize = Math.floor(ctx.sampleRate * 0.14);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.14);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    noise.connect(filter).connect(gain).connect(ctx.destination);
    noise.start(now);

    // 2. 轻量能量滑音
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.11);
    og.gain.setValueAtTime(0.12, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(og).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  /** 落地轻踏音效 */
  public playLand(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.065);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  /** 命中肉体的短促打击厚重音 */
  public playHitImpact(heavy = false): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = heavy ? 0.12 : 0.075;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(heavy ? 185 : 240, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 45 : 75, now + dur);
    gain.gain.setValueAtTime(heavy ? 0.18 : 0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  /** 怪物发现 / Boss 蓄力重劈感叹号预警音（加分项 C） */
  public playAlert(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [680, 980];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.065);
    });
  }

  /** 弹跳弹簧垫音效（加分项 B） */
  public playBounce(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.16);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  /** 通关复古 8-bit 胜利号角 */
  public playVictoryFanfare(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const melody = [
      { f: 523.25, t: 0.0, d: 0.11 },
      { f: 659.25, t: 0.11, d: 0.11 },
      { f: 783.99, t: 0.22, d: 0.11 },
      { f: 1046.5, t: 0.34, d: 0.34 },
    ];
    for (const n of melody) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      gain.gain.setValueAtTime(0.11, now + n.t);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.01);
    }
  }

  /** 阵亡低沉下降音效 */
  public playGameOver(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [280, 210, 145];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const t = now + idx * 0.075;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  /** 弹反清脆金属叮当音（高频双谐波） */
  public playDeflect(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [1180, 1760];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.18, now + 0.14);
      gain.gain.setValueAtTime(idx === 0 ? 0.18 : 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    });
  }

  /** 擦弹刷新冲刺冷却电光音 */
  public playGraze(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [880, 1320, 1760];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.03;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.09);
    });
  }

  /** 扔剑 / 投掷武器破风音 */
  public playThrow(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.12);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /** 空手飞踢厚重冲击音 */
  public playKick(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /** 重甲盾牌格挡弹刀音 */
  public playClang(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    [620, 935].forEach((f) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.1);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    });
  }

  /** 空武器砸晕清脆闷响 */
  public playStun(): void {
    const ctx = this.ensureSynth();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.13);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }
}

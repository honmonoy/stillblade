import type { AssetLoader } from '../core/AssetLoader';
import { clamp, GAME_HEIGHT, GAME_WIDTH, type GameState, type Rect } from '../core/Constants';
import { LEVELS } from '../world/LevelData';
import type { UiCanvas } from './UiCanvas';

export interface RunSummary {
  elapsedSec: number;
  deaths: number;
  deflects: number;
  grazes: number;
  swordThrowKills: number;
  meatShieldBlocks: number;
  kills: number;
}

export interface ReplayUiInfo {
  progress: number;
  playTime: number;
  durationSec: number;
  speed: number;
  paused: boolean;
  finished: boolean;
  stageLabel: string;
  hasReplay: boolean;
  /** 回放结束后应返回过关页还是终局结算页 */
  fromFinalStage: boolean;
}

export type OverlayAction =
  | { type: 'start_stage'; stageIndex: number }
  | { type: 'resume' }
  | { type: 'restart_stage' }
  | { type: 'to_title' }
  | { type: 'next_stage' }
  | { type: 'play_replay' }
  | { type: 'replay_restart' }
  | { type: 'replay_toggle_pause' }
  | { type: 'replay_speed_delta'; delta: number }
  | { type: 'replay_speed_reset' }
  | { type: 'exit_replay' };

interface UiButton {
  rect: Rect;
  action: OverlayAction;
}

interface VictoryRank {
  rank: 'S' | 'A' | 'B' | 'C';
  color: string;
  glow: string;
  title: string;
  score: number;
}

function evaluateVictoryRank(summary: RunSummary): VictoryRank {
  const styleScore =
    summary.kills * 120 +
    summary.deflects * 260 +
    summary.grazes * 180 +
    summary.swordThrowKills * 220 +
    summary.meatShieldBlocks * 300;
  const speedBonus = Math.max(0, Math.round((240 - summary.elapsedSec) * 6));
  const deathPenalty = summary.deaths * 90;
  const score = Math.max(600, styleScore + speedBonus - deathPenalty);

  if (score >= 3400 && summary.deaths <= 6) {
    return {
      rank: 'S',
      color: '#ffd166',
      glow: 'rgba(255, 209, 102, 0.25)',
      title: '荆棘时停剑圣',
      score,
    };
  }
  if (score >= 2300) {
    return {
      rank: 'A',
      color: '#c77dff',
      glow: 'rgba(199, 125, 255, 0.24)',
      title: '猩红弹反宗师',
      score,
    };
  }
  if (score >= 1500) {
    return {
      rank: 'B',
      color: '#4cc9f0',
      glow: 'rgba(76, 201, 240, 0.22)',
      title: '破晓无畏骑士',
      score,
    };
  }
  return {
    rank: 'C',
    color: '#cbd5e1',
    glow: 'rgba(203, 213, 225, 0.18)',
    title: '坚毅闯关侠客',
    score,
  };
}

function hitRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** 回放进度条的虚拟坐标（用于精准点击与按住拖拽） */
export const REPLAY_BAR_RECT: Rect = { x: 12, y: GAME_HEIGHT - 33, w: GAME_WIDTH - 24, h: 10 };

/**
 * 高清界面覆层（可视化选关 + 每关过关回放选项 + 可拖拽进度条/0.1×变速回放播放器 + S/A/B/C 结算）
 */
export class Overlay {
  private time = 0;
  private buttons: UiButton[] = [];

  public update(dt: number): void {
    this.time += dt;
  }

  public hitTest(mx: number, my: number): OverlayAction | null {
    for (const btn of this.buttons) {
      if (hitRect(btn.rect, mx, my)) {
        return btn.action;
      }
    }
    return null;
  }

  /** 判断坐标是否落在回放进度条热区内，并返回对应 0~1 进度比 */
  public hitTestReplayBar(mx: number, my: number): number | null {
    const r = REPLAY_BAR_RECT;
    if (mx >= r.x - 4 && mx <= r.x + r.w + 4 && my >= r.y - 4 && my <= r.y + r.h + 4) {
      return clamp((mx - r.x) / r.w, 0, 1);
    }
    return null;
  }

  public render(
    ui: UiCanvas,
    state: GameState,
    assets: AssetLoader | null,
    loadProgress: number,
    summary: RunSummary,
    nextStageName: string,
    mouseX: number,
    mouseY: number,
    replayInfo?: ReplayUiInfo
  ): void {
    this.buttons = [];
    if (state === 'LOADING') {
      this.renderLoading(ui, loadProgress);
    } else if (state === 'TITLE' && assets) {
      this.renderTitle(ui, assets, mouseX, mouseY);
    } else if (state === 'PAUSED') {
      this.renderPaused(ui, mouseX, mouseY);
    } else if (state === 'LEVEL_CLEAR') {
      this.renderLevelClear(ui, nextStageName, mouseX, mouseY, replayInfo?.hasReplay ?? false);
    } else if (state === 'REPLAY' && replayInfo) {
      this.renderReplayHud(ui, replayInfo, mouseX, mouseY);
    } else if (state === 'VICTORY') {
      this.renderVictory(ui, summary, mouseX, mouseY, replayInfo?.hasReplay ?? false);
    }
  }

  private drawButton(
    ui: UiCanvas,
    rect: Rect,
    label: string,
    action: OverlayAction,
    mouseX: number,
    mouseY: number,
    accent = '#4cc9f0',
    sublabel?: string
  ): void {
    this.buttons.push({ rect, action });
    const hovered = hitRect(rect, mouseX, mouseY);
    ui.fillRect(
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      hovered ? 'rgba(42, 34, 68, 0.96)' : 'rgba(18, 16, 32, 0.88)'
    );
    ui.strokeRect(rect.x, rect.y, rect.w, rect.h, hovered ? '#ffffff' : accent, hovered ? 1.3 : 1);

    if (sublabel) {
      ui.text(label, rect.x + rect.w / 2, rect.y + rect.h * 0.44, {
        size: 6.4,
        color: hovered ? '#ffffff' : '#f2ecff',
        align: 'center',
        bold: true,
      });
      ui.text(sublabel, rect.x + rect.w / 2, rect.y + rect.h * 0.8, {
        size: 4.9,
        color: hovered ? accent : '#9fa8c4',
        align: 'center',
      });
    } else {
      ui.text(label, rect.x + rect.w / 2, rect.y + rect.h * 0.65, {
        size: 6.2,
        color: hovered ? '#ffffff' : '#f2ecff',
        align: 'center',
        bold: true,
      });
    }
  }

  private renderLoading(ui: UiCanvas, progress: number): void {
    ui.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT, '#0d0c14');
    ui.text('STILLBLADE', GAME_WIDTH / 2, 84, {
      size: 14,
      color: '#ffffff',
      align: 'center',
      bold: true,
      mono: true,
    });
    ui.text('凝 时 之 刃', GAME_WIDTH / 2, 95, {
      size: 6.5,
      color: '#72efdd',
      align: 'center',
      bold: true,
    });
    const bw = 156;
    const bx = (GAME_WIDTH - bw) / 2;
    ui.fillRect(bx, 104, bw, 7, '#1f1c2e');
    ui.fillRect(bx, 104, bw * progress, 7, '#ff2a54');
    ui.strokeRect(bx, 104, bw, 7, '#4cc9f0', 1);
    ui.text(`加载资源中... ${Math.round(progress * 100)}%`, GAME_WIDTH / 2, 126, {
      size: 6.4,
      color: '#a9b5cc',
      align: 'center',
    });
  }

  private renderTitle(
    ui: UiCanvas,
    assets: AssetLoader,
    mouseX: number,
    mouseY: number
  ): void {
    ui.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT, 'rgba(8, 10, 20, 0.58)');

    ui.fillRect(0, GAME_HEIGHT - 26, GAME_WIDTH, 26, '#12131f');
    ui.fillRect(0, GAME_HEIGHT - 26, GAME_WIDTH, 1.8, '#4cc9f0');

    const kf = Math.floor(this.time * 6) % 6;
    ui.drawSprite(
      assets.get('soldier_idle'),
      kf * 100,
      0,
      100,
      100,
      54 - 50,
      GAME_HEIGHT - 26 - 57,
      100,
      100
    );

    const floatY = Math.sin(this.time * 2.2) * 1.8;
    ui.text('STILLBLADE', GAME_WIDTH / 2, 40 + floatY, {
      size: 22,
      color: '#ffffff',
      align: 'center',
      bold: true,
      mono: true,
    });
    ui.fillRect(GAME_WIDTH / 2 - 96, 48 + floatY, 96, 1.5, '#ff2a54');
    ui.fillRect(GAME_WIDTH / 2, 48 + floatY, 96, 1.5, '#4cc9f0');

    ui.text('凝时之刃 · 你动，时间才动 · 一击必杀战术动作', GAME_WIDTH / 2, 61 + floatY, {
      size: 6.8,
      color: '#d9ecff',
      align: 'center',
      bold: true,
    });

    this.drawButton(
      ui,
      { x: GAME_WIDTH / 2 - 76, y: 74, w: 152, h: 20 },
      '▶ 开始完整闯关 (第 1~4 关)',
      { type: 'start_stage', stageIndex: 0 },
      mouseX,
      mouseY,
      '#ff2a54'
    );

    ui.text('— 或点击下方关卡卡片直接进入 —', GAME_WIDTH / 2, 107, {
      size: 5.5,
      color: '#9ec5de',
      align: 'center',
      bold: true,
    });

    const cardW = 82;
    const cardH = 30;
    const gap = 8;
    const totalW = LEVELS.length * cardW + (LEVELS.length - 1) * gap;
    const startX = (GAME_WIDTH - totalW) / 2;
    const accents = ['#72efdd', '#80edff', '#ff9f1c', '#d000ff'];
    const themes = ['森林 · 弹反/盾兵', '雪原 · 毒蛇/史莱姆', '熔岩 · 空手夺剑', '王座 · 终极Boss'];

    for (let i = 0; i < LEVELS.length; i++) {
      this.drawButton(
        ui,
        { x: startX + i * (cardW + gap), y: 113, w: cardW, h: cardH },
        `${i + 1}. ${LEVELS[i].shortTitle}`,
        { type: 'start_stage', stageIndex: i },
        mouseX,
        mouseY,
        accents[i % accents.length],
        themes[i % themes.length]
      );
    }

    const isTouch = document.body.classList.contains('is-touch');
    ui.text(
      isTouch
        ? '左摇杆 移动/下拉放流 · 斩 挥剑/滑瞄弹反 · 扔剑 滑瞄飞剑 · 冲刺/跳'
        : 'A/D 移动 · SPACE 二段跳 · S 放流时间 · SHIFT 冲刺 · 左键 挥剑/弹反 · 右键/Q 扔剑',
      GAME_WIDTH / 2,
      160,
      {
        size: 5.4,
        color: '#c9d6ea',
        align: 'center',
        bold: true,
      }
    );
    ui.text(
      isTouch
        ? '提示：按住「斩」滑动可拉线控制弹反方向 · 按住「扔剑」滑动可精准投掷'
        : '提示：随时可在暂停菜单(ESC)或按 F1~F4 切换任意关卡',
      GAME_WIDTH / 2,
      173,
      {
        size: 5.2,
        color: '#8ecae6',
        align: 'center',
      }
    );
  }

  private renderPaused(ui: UiCanvas, mouseX: number, mouseY: number): void {
    ui.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT, 'rgba(8, 10, 20, 0.76)');
    const bw = 248;
    const bh = 138;
    const bx = (GAME_WIDTH - bw) / 2;
    const by = (GAME_HEIGHT - bh) / 2;
    ui.fillRect(bx, by, bw, bh, '#141524');
    ui.strokeRect(bx, by, bw, bh, '#4cc9f0', 1.2);

    ui.text('PAUSED · 暂停与选关', GAME_WIDTH / 2, by + 20, {
      size: 10,
      color: '#ffffff',
      align: 'center',
      bold: true,
    });

    this.drawButton(
      ui,
      { x: bx + 16, y: by + 30, w: 102, h: 19 },
      '继续战斗 [ESC]',
      { type: 'resume' },
      mouseX,
      mouseY,
      '#72efdd'
    );
    this.drawButton(
      ui,
      { x: bx + bw - 118, y: by + 30, w: 102, h: 19 },
      '重启本关 [R]',
      { type: 'restart_stage' },
      mouseX,
      mouseY,
      '#ffd166'
    );

    ui.text('快捷选关（点击直达）', GAME_WIDTH / 2, by + 63, {
      size: 5.6,
      color: '#9ec5de',
      align: 'center',
      bold: true,
    });

    const cw = 52;
    const ch = 24;
    const gap = 5;
    const sx = (GAME_WIDTH - (cw * 4 + gap * 3)) / 2;
    for (let i = 0; i < LEVELS.length; i++) {
      this.drawButton(
        ui,
        { x: sx + i * (cw + gap), y: by + 69, w: cw, h: ch },
        `第${i + 1}关`,
        { type: 'start_stage', stageIndex: i },
        mouseX,
        mouseY,
        i === 3 ? '#d000ff' : '#4cc9f0',
        LEVELS[i].shortTitle
      );
    }

    this.drawButton(
      ui,
      { x: GAME_WIDTH / 2 - 58, y: by + 104, w: 116, h: 19 },
      '返回标题页',
      { type: 'to_title' },
      mouseX,
      mouseY,
      '#ff6b6b'
    );
  }

  /** 每关通关选项页：由玩家自由选择「1.0× 观看本关回放」或「直接进入下一关」！ */
  private renderLevelClear(
    ui: UiCanvas,
    nextStageName: string,
    mouseX: number,
    mouseY: number,
    hasReplay: boolean
  ): void {
    ui.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT, 'rgba(8, 12, 24, 0.76)');

    const bw = 248;
    const bh = 104;
    const bx = (GAME_WIDTH - bw) / 2;
    const by = (GAME_HEIGHT - bh) / 2;
    ui.fillRect(bx, by, bw, bh, '#131524');
    ui.strokeRect(bx, by, bw, bh, '#72efdd', 1.3);

    ui.text('STAGE CLEARED!', GAME_WIDTH / 2, by + 26, {
      size: 14,
      color: '#72efdd',
      align: 'center',
      bold: true,
      mono: true,
    });
    ui.text(`下一战区：${nextStageName}`, GAME_WIDTH / 2, by + 44, {
      size: 7.4,
      color: '#ffffff',
      align: 'center',
      bold: true,
    });

    if (hasReplay) {
      this.drawButton(
        ui,
        { x: bx + 14, y: by + 58, w: 106, h: 24 },
        '▶ 1.0× 本关回放',
        { type: 'play_replay' },
        mouseX,
        mouseY,
        '#ff2a54'
      );
      this.drawButton(
        ui,
        { x: bx + bw - 120, y: by + 58, w: 106, h: 24 },
        '进入下一关 →',
        { type: 'next_stage' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    } else {
      this.drawButton(
        ui,
        { x: GAME_WIDTH / 2 - 66, y: by + 58, w: 132, h: 24 },
        '进入下一关 → [ENTER]',
        { type: 'next_stage' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    }

    const isTouch = document.body.classList.contains('is-touch');
    ui.text(
      isTouch
        ? '点击按钮进入下一关，或观看本关 1.0× 精准变速回放'
        : '按 ENTER 直接下一关 · 点击按钮观看本关精准变速回放',
      GAME_WIDTH / 2,
      by + 95,
      {
        size: 5.2,
        color: '#9ec5de',
        align: 'center',
      }
    );
  }

  /** 专业级单关回放播放器（可拖动进度条 + 0.1× 分度值精准调速 + 暂停/重播/继续） */
  private renderReplayHud(
    ui: UiCanvas,
    info: ReplayUiInfo,
    mouseX: number,
    mouseY: number
  ): void {
    // 顶部影院栏
    ui.fillRect(0, 0, GAME_WIDTH, 20, 'rgba(6, 7, 14, 0.90)');
    ui.fillRect(0, 20, GAME_WIDTH, 1, 'rgba(255, 42, 84, 0.72)');

    const blink = !info.paused && !info.finished && Math.floor(this.time * 3) % 2 === 0;
    ui.text(
      info.paused
        ? '⏸ 回放已暂停'
        : info.finished
          ? '■ 回放结束'
          : blink
            ? `● 回放中 (${info.speed.toFixed(1)}×)`
            : `○ 回放中 (${info.speed.toFixed(1)}×)`,
      10,
      13.2,
      {
        size: 6.3,
        color: info.paused ? '#ffd166' : '#ff4d6d',
        bold: true,
      }
    );

    ui.text(`${info.stageLabel} · 通关回放`, GAME_WIDTH / 2, 13.2, {
      size: 6.2,
      color: '#e0f2fe',
      align: 'center',
      bold: true,
    });

    ui.text(
      `${info.playTime.toFixed(2)}s / ${info.durationSec.toFixed(2)}s`,
      GAME_WIDTH - 10,
      13.2,
      {
        size: 6,
        color: '#a8dadc',
        align: 'right',
        bold: true,
        mono: true,
      }
    );

    // 底部专业控制栏（含可拖拽进度条 + 播放/暂停 + 0.1× 调速 + 返回/下一关）
    ui.fillRect(0, GAME_HEIGHT - 38, GAME_WIDTH, 38, 'rgba(6, 7, 14, 0.94)');
    ui.fillRect(0, GAME_HEIGHT - 38, GAME_WIDTH, 1, 'rgba(76, 201, 240, 0.72)');

    // 1. 可拖拽/点击进度条
    const bar = REPLAY_BAR_RECT;
    const hoveringBar = this.hitTestReplayBar(mouseX, mouseY) !== null;
    ui.fillRect(bar.x, bar.y + 3, bar.w, 4, '#222538');
    ui.fillRect(bar.x, bar.y + 3, bar.w * info.progress, 4, '#72efdd');
    ui.strokeRect(bar.x, bar.y + 3, bar.w, 4, hoveringBar ? '#ffffff' : '#4cc9f0', 0.8);

    // 进度条拖拽滑块把手
    const handleX = bar.x + bar.w * info.progress;
    ui.fillRect(handleX - 3, bar.y + 1, 6, 8, hoveringBar ? '#ffffff' : '#ffd166');
    ui.strokeRect(handleX - 3, bar.y + 1, 6, 8, '#131222', 0.8);

    // 2. 控制按钮行
    const by = GAME_HEIGHT - 20;
    const bh = 16;

    this.drawButton(
      ui,
      { x: 12, y: by, w: 42, h: bh },
      info.paused || info.finished ? '▶ 播放' : '⏸ 暂停',
      { type: 'replay_toggle_pause' },
      mouseX,
      mouseY,
      '#72efdd'
    );

    this.drawButton(
      ui,
      { x: 58, y: by, w: 38, h: bh },
      '↺ 重播',
      { type: 'replay_restart' },
      mouseX,
      mouseY,
      '#a8dadc'
    );

    // 0.1× 分度值精准调速控件：[-0.1×] [1.0×] [+0.1×]
    this.drawButton(
      ui,
      { x: 106, y: by, w: 32, h: bh },
      '-0.1×',
      { type: 'replay_speed_delta', delta: -0.1 },
      mouseX,
      mouseY,
      '#4cc9f0'
    );
    this.drawButton(
      ui,
      { x: 141, y: by, w: 36, h: bh },
      `${info.speed.toFixed(1)}×`,
      { type: 'replay_speed_reset' },
      mouseX,
      mouseY,
      Math.abs(info.speed - 1.0) < 0.01 ? '#ffd166' : '#c77dff'
    );
    this.drawButton(
      ui,
      { x: 180, y: by, w: 32, h: bh },
      '+0.1×',
      { type: 'replay_speed_delta', delta: 0.1 },
      mouseX,
      mouseY,
      '#4cc9f0'
    );

    // 右侧退出回放 / 进入下一关按钮
    if (info.fromFinalStage) {
      this.drawButton(
        ui,
        { x: GAME_WIDTH - 92, y: by, w: 80, h: bh },
        '返回结算页 →',
        { type: 'exit_replay' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    } else {
      this.drawButton(
        ui,
        { x: GAME_WIDTH - 142, y: by, w: 58, h: bh },
        '返回过关',
        { type: 'exit_replay' },
        mouseX,
        mouseY,
        '#a8dadc'
      );
      this.drawButton(
        ui,
        { x: GAME_WIDTH - 80, y: by, w: 68, h: bh },
        '下一关 →',
        { type: 'next_stage' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    }
  }

  /** 华丽 S/A/B/C 通关胜利结算界面（含 1.0× 本关 Boss 战回放与全选关按钮） */
  private renderVictory(
    ui: UiCanvas,
    summary: RunSummary,
    mouseX: number,
    mouseY: number,
    hasReplay: boolean
  ): void {
    const rankInfo = evaluateVictoryRank(summary);
    const pulse = 0.72 + Math.sin(this.time * 4.2) * 0.28;

    ui.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT, 'rgba(7, 8, 18, 0.84)');

    const bw = 310;
    const bh = 186;
    const bx = (GAME_WIDTH - bw) / 2;
    const by = (GAME_HEIGHT - bh) / 2;

    ui.fillRect(bx - 3, by - 3, bw + 6, bh + 6, rankInfo.glow, pulse);
    ui.fillRect(bx, by, bw, bh, '#131222');
    ui.strokeRect(bx, by, bw, bh, rankInfo.color, 1.5);
    ui.strokeRect(bx + 3, by + 3, bw - 6, bh - 6, 'rgba(255, 255, 255, 0.14)', 0.8);

    ui.fillRect(bx + 12, by + 37, (bw - 24) / 2, 1.2, '#ff2a54');
    ui.fillRect(bx + bw / 2, by + 37, (bw - 24) / 2, 1.2, '#72efdd');

    ui.text('STILLBLADE · VICTORY', GAME_WIDTH / 2, by + 19, {
      size: 12.5,
      color: '#ffe699',
      align: 'center',
      bold: true,
      mono: true,
    });
    ui.text(`荆棘魔君陨落 · 荣获称号「${rankInfo.title}」`, GAME_WIDTH / 2, by + 32, {
      size: 6.5,
      color: '#e6d8ff',
      align: 'center',
      bold: true,
    });

    const sx = bx + 14;
    const sy = by + 44;
    const sw = 198;
    const sh = 84;
    ui.fillRect(sx, sy, sw, sh, 'rgba(255, 255, 255, 0.035)');
    ui.strokeRect(sx, sy, sw, sh, 'rgba(148, 134, 184, 0.35)', 0.8);

    const mm = String(Math.floor(summary.elapsedSec / 60)).padStart(2, '0');
    const ss = String(Math.floor(summary.elapsedSec % 60)).padStart(2, '0');
    const c1 = sx + 10;
    const c2 = sx + sw - 10;

    ui.text('通关总耗时', c1, sy + 14, { size: 6.1, color: '#a8b2cc' });
    ui.text(`${mm}:${ss}`, c2, sy + 14, { size: 6.6, color: '#ffffff', align: 'right', bold: true, mono: true });

    ui.text('秒重开次数', c1, sy + 27, { size: 6.1, color: '#a8b2cc' });
    ui.text(`${summary.deaths} 次`, c2, sy + 27, { size: 6.4, color: '#ff8fab', align: 'right', bold: true });

    ui.text('成功弹反 / 擦弹刷新', c1, sy + 40, { size: 6.1, color: '#a8b2cc' });
    ui.text(`${summary.deflects} / ${summary.grazes}`, c2, sy + 40, {
      size: 6.6,
      color: '#72efdd',
      align: 'right',
      bold: true,
      mono: true,
    });

    ui.text('飞剑穿心 / 肉盾挡箭', c1, sy + 53, { size: 6.1, color: '#a8b2cc' });
    ui.text(`${summary.swordThrowKills} / ${summary.meatShieldBlocks}`, c2, sy + 53, {
      size: 6.6,
      color: '#ffd166',
      align: 'right',
      bold: true,
      mono: true,
    });

    ui.text('总计歼敌', c1, sy + 66, { size: 6.1, color: '#a8b2cc' });
    ui.text(`${summary.kills} 名`, c2, sy + 66, { size: 6.4, color: '#e0ecff', align: 'right', bold: true });

    ui.text('战术综合评分', c1, sy + 79, { size: 6.2, color: '#ffe599', bold: true });
    ui.text(`${rankInfo.score}`, c2, sy + 79, {
      size: 7.2,
      color: rankInfo.color,
      align: 'right',
      bold: true,
      mono: true,
    });

    const mx = bx + bw - 88;
    const my = sy;
    const mw = 74;
    const mh = 84;
    ui.fillRect(mx, my, mw, mh, rankInfo.glow, 0.55 + pulse * 0.25);
    ui.strokeRect(mx, my, mw, mh, rankInfo.color, 1.3);

    ui.text('FINAL RANK', mx + mw / 2, my + 15, {
      size: 5.6,
      color: '#d8cef0',
      align: 'center',
      bold: true,
      mono: true,
    });
    ui.text(rankInfo.rank, mx + mw / 2, my + 61, {
      size: 36,
      color: rankInfo.color,
      align: 'center',
      bold: true,
      mono: true,
    });

    const btnY = by + 135;
    if (hasReplay) {
      this.drawButton(
        ui,
        { x: bx + 14, y: btnY, w: 102, h: 19 },
        '▶ 1.0× Boss战回放',
        { type: 'play_replay' },
        mouseX,
        mouseY,
        '#ff2a54'
      );
      this.drawButton(
        ui,
        { x: bx + 122, y: btnY, w: 88, h: 19 },
        '↺ 重新闯关',
        { type: 'start_stage', stageIndex: 0 },
        mouseX,
        mouseY,
        '#72efdd'
      );
      this.drawButton(
        ui,
        { x: bx + 216, y: btnY, w: 80, h: 19 },
        '返回选关页',
        { type: 'to_title' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    } else {
      this.drawButton(
        ui,
        { x: bx + 44, y: btnY, w: 102, h: 19 },
        '↺ 重新闯关',
        { type: 'start_stage', stageIndex: 0 },
        mouseX,
        mouseY,
        '#72efdd'
      );
      this.drawButton(
        ui,
        { x: bx + 164, y: btnY, w: 102, h: 19 },
        '返回选关页',
        { type: 'to_title' },
        mouseX,
        mouseY,
        '#ffd166'
      );
    }

    const qy = by + 160;
    const qw = 66;
    const qgap = 6;
    const qsx = (GAME_WIDTH - (qw * 4 + qgap * 3)) / 2;
    for (let i = 0; i < LEVELS.length; i++) {
      this.drawButton(
        ui,
        { x: qsx + i * (qw + qgap), y: qy, w: qw, h: 16 },
        `${i + 1}.${LEVELS[i].shortTitle}`,
        { type: 'start_stage', stageIndex: i },
        mouseX,
        mouseY,
        i === 3 ? '#d000ff' : '#4cc9f0'
      );
    }
  }
}

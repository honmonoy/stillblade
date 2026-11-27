import { GAME_HEIGHT, GAME_WIDTH, TIME_CFG } from '../core/Constants';
import type { ThornOverlord } from '../entities/Enemies';
import type { Player } from '../entities/Player';
import type { UiCanvas } from './UiCanvas';

export interface HudSnapshot {
  stageIndex: number;
  stageTotal: number;
  stageSubtitle: string;
  stageTip: string;
  enemiesLeft: number;
  timeScale: number;
  /** 0~1 平滑护眼视觉慢放权重（避免高频操作时 HUD 边框频闪） */
  slowVisualBlend: number;
  deaths: number;
  deflects: number;
  grazes: number;
  muted: boolean;
  bannerText: string;
  bannerSub: string;
  bannerAlpha: number;
  /** 若当前空手且魔剑在镜头外，显示屏幕边缘方向指引 */
  swordIndicatorDir: -1 | 0 | 1;
  /** 第 4 关终极 Boss 专属血条状态 */
  finalBoss: ThornOverlord | null;
  /** 是否为手机触屏模式（自动隐藏 PC 快捷键标识） */
  isTouchMode: boolean;
  /** 当前鼠标坐标（用于暂停按钮悬停高亮） */
  mouseX: number;
  mouseY: number;
}

const PAUSE_BTN_RECT = { x: 222, y: 5, w: 23, h: 15 };

/**
 * 极简高对比战术 HUD（类 SUPERHOT 风格，高清 DPR 渲染零模糊）
 */
export class HUD {
  /** 命中检测顶部可点击暂停按钮（桌面端） */
  public hitTestPause(mx: number, my: number): boolean {
    const r = PAUSE_BTN_RECT;
    return mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h;
  }

  public render(ui: UiCanvas, player: Player, snap: HudSnapshot): void {
    const isSlow = snap.timeScale < TIME_CFG.VISUAL_SLOW_THRESHOLD;
    const blend = snap.slowVisualBlend;

    // 慢动作冰蓝边框跟随 slowVisualBlend 柔顺淡入淡出，杜绝频闪
    if (blend > 0.03) {
      ui.strokeRect(
        1,
        1,
        GAME_WIDTH - 2,
        GAME_HEIGHT - 2,
        `rgba(76, 201, 240, ${(blend * 0.36).toFixed(3)})`,
        1.5
      );
    }

    // ========== 左上角：武器栏 + 冲刺冷却 (x: 5..159, h: 34) ==========
    ui.fillRect(5, 5, 154, 34, 'rgba(10, 9, 18, 0.78)');
    ui.strokeRect(
      5,
      5,
      154,
      34,
      blend > 0.45 ? 'rgba(76, 201, 240, 0.65)' : 'rgba(184, 168, 212, 0.55)',
      1
    );

    // 武器槽 1：魔剑 / 空手飞踢
    const s1Active = player.activeSlot === 'sword';
    const s1Label = snap.isTouchMode
      ? player.hasSword
        ? '魔剑'
        : '空手·飞踢'
      : player.hasSword
        ? '[1]魔剑'
        : '[1]空手·飞踢';
    ui.fillRect(
      8,
      8,
      50,
      12,
      s1Active
        ? player.hasSword
          ? 'rgba(72, 239, 221, 0.26)'
          : 'rgba(255, 230, 109, 0.26)'
        : 'rgba(28, 24, 42, 0.8)'
    );
    ui.strokeRect(
      8,
      8,
      50,
      12,
      s1Active ? (player.hasSword ? '#72efdd' : '#ffe66d') : '#4a4166',
      s1Active ? 1.1 : 0.7
    );
    ui.text(s1Label, 33, 16.2, {
      size: 5.2,
      color: s1Active ? '#ffffff' : '#8d84a6',
      align: 'center',
      bold: s1Active,
    });

    // 武器槽 2：抢来的短弓
    const s2Active = player.activeSlot === 'bow';
    ui.fillRect(
      61,
      8,
      46,
      12,
      s2Active ? 'rgba(128, 237, 255, 0.25)' : 'rgba(24, 20, 36, 0.75)'
    );
    ui.strokeRect(
      61,
      8,
      46,
      12,
      s2Active ? '#80edff' : player.hasBow ? '#5a6d85' : '#332c45',
      s2Active ? 1.1 : 0.7
    );
    ui.text(
      player.hasBow
        ? snap.isTouchMode
          ? `弓×${player.bowAmmo}`
          : `[2]弓×${player.bowAmmo}`
        : snap.isTouchMode
          ? '弓:空'
          : '[2]空',
      84,
      16.2,
      {
      size: 5.2,
      color: s2Active ? '#e0fbfc' : player.hasBow ? '#b9d6e5' : '#58506e',
      align: 'center',
      bold: s2Active,
    });

    // 武器槽 3：抢来的法杖
    const s3Active = player.activeSlot === 'staff';
    ui.fillRect(
      110,
      8,
      46,
      12,
      s3Active ? 'rgba(255, 186, 8, 0.25)' : 'rgba(24, 20, 36, 0.75)'
    );
    ui.strokeRect(
      110,
      8,
      46,
      12,
      s3Active ? '#ffd166' : player.hasStaff ? '#856c45' : '#332c45',
      s3Active ? 1.1 : 0.7
    );
    ui.text(
      player.hasStaff
        ? snap.isTouchMode
          ? `杖×${player.staffAmmo}`
          : `[3]杖×${player.staffAmmo}`
        : snap.isTouchMode
          ? '杖:空'
          : '[3]空',
      133,
      16.2,
      {
      size: 5.2,
      color: s3Active ? '#fff3b0' : player.hasStaff ? '#e8cfa0' : '#58506e',
      align: 'center',
      bold: s3Active,
    });

    // Shift 冲刺冷却条（擦弹刷新时亮蓝闪烁）
    const dashReady = player.dashCooldownRatio >= 1;
    const grazeBoost = player.grazeFlashTimer > 0;
    ui.text(snap.isTouchMode ? '冲刺能量' : '冲刺[SHIFT]', 8, 32.8, {
      size: 5.2,
      color: grazeBoost ? '#ffffff' : dashReady ? '#72efdd' : '#8a9bb0',
      bold: true,
    });
    const bx = 52;
    const by = 27.5;
    const bw = 103;
    ui.fillRect(bx, by, bw, 6, '#181426');
    ui.fillRect(
      bx,
      by,
      bw * player.dashCooldownRatio,
      6,
      grazeBoost ? '#ffffff' : dashReady ? '#4cc9f0' : '#35607a'
    );
    ui.strokeRect(bx, by, bw, 6, grazeBoost ? '#72efdd' : '#4b4568', 0.8);

    // ========== 顶部中央：时间流速状态指示 + 可点击暂停按钮（桌面端） ==========
    const timeX = snap.isTouchMode ? (GAME_WIDTH - 64) / 2 : 163;
    const timeW = snap.isTouchMode ? 64 : 56;
    ui.fillRect(timeX, 5, timeW, 15, 'rgba(10, 9, 18, 0.82)');
    ui.strokeRect(timeX, 5, timeW, 15, isSlow ? '#4cc9f0' : '#ff9f1c', 1);
    ui.text(isSlow ? '静止 0.04×' : '流动 1.00×', timeX + timeW / 2, 14.8, {
      size: 5.6,
      color: isSlow ? '#90e0ef' : '#ffd166',
      align: 'center',
      bold: true,
    });

    if (!snap.isTouchMode) {
      const pr = PAUSE_BTN_RECT;
      const hovered = this.hitTestPause(snap.mouseX, snap.mouseY);
      ui.fillRect(
        pr.x,
        pr.y,
        pr.w,
        pr.h,
        hovered ? 'rgba(76, 201, 240, 0.28)' : 'rgba(14, 13, 26, 0.84)'
      );
      ui.strokeRect(pr.x, pr.y, pr.w, pr.h, hovered ? '#72efdd' : 'rgba(184, 168, 212, 0.65)', 1);
      // 绘制清晰的双竖线暂停图标
      const barCol = hovered ? '#ffffff' : '#e6ecff';
      ui.fillRect(pr.x + 8, pr.y + 4, 2.4, 7, barCol);
      ui.fillRect(pr.x + 12.6, pr.y + 4, 2.4, 7, barCol);
    }

    // ========== 右上角：关卡、剩余目标、实时死亡次数、弹反/擦弹战绩 (x: 249..379, h: 34) ==========
    const rx = GAME_WIDTH - 135;
    ui.fillRect(rx, 5, 130, 34, 'rgba(10, 9, 18, 0.78)');
    ui.strokeRect(rx, 5, 130, 34, 'rgba(255, 68, 92, 0.55)', 1);

    ui.text(snap.stageSubtitle, rx + 5, 14.2, {
      size: 5.4,
      color: '#f2e9fc',
      bold: true,
    });
    ui.text(snap.muted ? '静音' : '音效', GAME_WIDTH - 9, 14.2, {
      size: 5.1,
      color: snap.muted ? '#ff6b6b' : '#8ce99a',
      align: 'right',
      bold: true,
    });

    ui.text(`剩余目标 ${snap.enemiesLeft}`, rx + 5, 24.4, {
      size: 5.4,
      color: snap.enemiesLeft > 0 ? '#ff4d6d' : '#72efdd',
      bold: true,
    });
    ui.text(`死亡 ${snap.deaths}`, GAME_WIDTH - 9, 24.4, {
      size: 5.4,
      color: snap.deaths > 0 ? '#ff8fa3' : '#cfd8e8',
      align: 'right',
      bold: true,
    });

    ui.text(`弹反 ${snap.deflects}  ·  擦弹 ${snap.grazes}`, rx + 5, 34.4, {
      size: 5.1,
      color: '#a8dadc',
      bold: true,
    });

    // ========== 底部区域：第 4 关终极 Boss 血条 OR 普通关卡提示条 ==========
    if (snap.finalBoss && snap.finalBoss.alive) {
      const boss = snap.finalBoss;
      const shielded = boss.hasMagicShield();
      const barW = 216;
      const bx = (GAME_WIDTH - barW) / 2;
      const by = GAME_HEIGHT - 17;

      ui.fillRect(bx - 10, by - 14, barW + 20, 27, 'rgba(12, 8, 22, 0.88)');
      ui.strokeRect(
        bx - 10,
        by - 14,
        barW + 20,
        27,
        shielded ? '#d000ff' : '#72efdd',
        1.1
      );

      ui.text(boss.displayName, bx - 4, by - 4.2, {
        size: 5.8,
        color: '#ffe599',
        bold: true,
      });
      ui.text(
        shielded ? '魔能护盾 · 弹反魔法球破防!' : '护盾已破 · 速攻输出!',
        bx + barW + 4,
        by - 4.2,
        {
          size: 5.6,
          color: shielded ? '#ff8fab' : '#72efdd',
          align: 'right',
          bold: true,
        }
      );

      // 5 格分段式 Boss 血条
      const segGap = 3;
      const segW = (barW - segGap * (boss.maxHp - 1)) / boss.maxHp;
      for (let i = 0; i < boss.maxHp; i++) {
        const sx = bx + i * (segW + segGap);
        ui.fillRect(sx, by, segW, 7, '#221329');
        if (i < boss.hp) {
          ui.fillRect(sx, by, segW, 7, shielded ? '#d91e6b' : '#ff2a54');
          ui.fillRect(sx, by, segW, 2, 'rgba(255, 255, 255, 0.3)');
        }
        ui.strokeRect(sx, by, segW, 7, '#6b2a4d', 0.8);
      }
    } else {
      ui.fillRect(10, GAME_HEIGHT - 16, GAME_WIDTH - 20, 12, 'rgba(10, 9, 18, 0.76)');
      ui.strokeRect(10, GAME_HEIGHT - 16, GAME_WIDTH - 20, 12, 'rgba(132, 120, 168, 0.45)', 0.8);
      ui.text(snap.stageTip, GAME_WIDTH / 2, GAME_HEIGHT - 7.8, {
        size: 5.3,
        color: '#e5dcf5',
        align: 'center',
        bold: true,
      });
    }

    // ========== 屏幕边缘：绝境反杀祭坛魔剑方向指引 ==========
    if (snap.swordIndicatorDir !== 0) {
      const rightSide = snap.swordIndicatorDir > 0;
      const ix = rightSide ? GAME_WIDTH - 48 : 8;
      const iy = GAME_HEIGHT / 2 - 12;
      ui.fillRect(ix, iy, 40, 16, 'rgba(10, 20, 32, 0.86)');
      ui.strokeRect(ix, iy, 40, 16, '#72efdd', 1.1);
      ui.text(rightSide ? '魔剑 →' : '← 魔剑', ix + 20, iy + 10.6, {
        size: 6,
        color: '#72efdd',
        align: 'center',
        bold: true,
      });
    }

    // ========== 屏幕中央：入场 / 清关横幅 ==========
    if (snap.bannerAlpha > 0.01 && snap.bannerText) {
      const a = Math.min(1, snap.bannerAlpha);
      const cy = 62;
      ui.fillRect(GAME_WIDTH / 2 - 122, cy - 16, 244, 32, 'rgba(10, 9, 18, 0.86)', a);
      ui.fillRect(GAME_WIDTH / 2 - 122, cy - 16, 244, 1.2, '#ff4d6d', a);
      ui.fillRect(GAME_WIDTH / 2 - 122, cy + 15, 244, 1.2, '#4cc9f0', a);
      ui.text(snap.bannerText, GAME_WIDTH / 2, cy - 2.5, {
        size: 8.6,
        color: '#ffffff',
        align: 'center',
        bold: true,
        mono: true,
        alpha: a,
      });
      ui.text(snap.bannerSub, GAME_WIDTH / 2, cy + 10, {
        size: 6.6,
        color: '#90e0ef',
        align: 'center',
        bold: true,
        alpha: a,
      });
    }
  }
}

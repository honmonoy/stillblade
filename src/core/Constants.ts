/**
 * 游戏全局常量与基础数据结构定义（类 SUPERHOT 时间绑定动作版）
 */

export const GAME_WIDTH = 384;
export const GAME_HEIGHT = 216;
export const TILE_SIZE = 16;

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

export type GameState =
  | 'LOADING'
  | 'TITLE'
  | 'PLAYING'
  | 'PAUSED'
  | 'LEVEL_CLEAR'
  | 'REPLAY'
  | 'VICTORY';

export type LevelTheme = 'forest' | 'snow' | 'keep';

/** 武器栏位类型：1=魔剑(扔出后为空手)、2=抢来的短弓、3=抢来的法杖 */
export type WeaponSlot = 'sword' | 'bow' | 'staff';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 矩形相交判定（AABB） */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

/** 扩展矩形（用于擦弹框与宽容拾取判定） */
export function expandRect(r: Rect, pad: number): Rect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    w: r.w + pad * 2,
    h: r.h + pad * 2,
  };
}

/** 数值钳制 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 时间流速与一击必杀重开配置 */
export const TIME_CFG = {
  IDLE_SCALE: 0.04,
  ACTIVE_SCALE: 1.0,
  VISUAL_SLOW_THRESHOLD: 0.2,
  DEATH_RESTART_DELAY: 0.35,
} as const;

/** 骑士物理与战斗手感常量 */
export const PLAYER_CFG = {
  WIDTH: 10,
  HEIGHT: 16,

  // 水平移动（干脆响应、即停即止，配合时间静止手感极佳）
  MOVE_SPEED: 118,
  GROUND_ACCEL: 1150,
  GROUND_DECEL: 1450,
  AIR_ACCEL: 720,
  AIR_DECEL: 340,

  // 跳跃、二段跳与土狼时间/缓冲
  GRAVITY: 620,
  FALL_GRAVITY_MULT: 1.32,
  APEX_GRAVITY_MULT: 0.72,
  APEX_VEL_THRESHOLD: 34,
  MAX_FALL_SPEED: 295,
  JUMP_SPEED: 240,
  DOUBLE_JUMP_SPEED: 224,
  MAX_AIR_JUMPS: 1,
  JUMP_CUT_MULT: 0.45,
  COYOTE_TIME: 0.11,
  JUMP_BUFFER_TIME: 0.12,

  // 魔剑挥砍与弹反（鼠标左键）
  SLASH_DURATION: 0.23,
  SLASH_COOLDOWN: 0.09,
  SLASH_REACH: 26,
  DEFLECT_RADIUS: 29,

  // 空手飞踢（扔剑后按鼠标左键）
  KICK_DURATION: 0.22,
  KICK_SPEED: 215,
  KICK_COOLDOWN: 0.16,

  // 投掷武器（鼠标右键 / Q）
  THROW_SWORD_SPEED: 325,
  THROW_WEAPON_SPEED: 265,
  THROW_ANIM_DURATION: 0.16,

  // 抢夺武器（短弓 3 发 / 法杖 2 发）
  BOW_AMMO: 3,
  STAFF_AMMO: 2,
  BOW_DURATION: 0.24,
  STAFF_DURATION: 0.26,
  PLAYER_ARROW_SPEED: 295,
  PLAYER_FIREBALL_SPEED: 205,

  // 无敌冲刺（Shift）与擦弹刷新
  DASH_SPEED: 280,
  DASH_DURATION: 0.155,
  DASH_COOLDOWN: 1.1,
  GRAZE_PAD: 8,
} as const;

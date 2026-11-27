/**
 * 静态资源预加载器
 * 统一加载所有精灵图与音频路径映射，并对外暴露加载进度
 */

export const IMAGE_MANIFEST = {
  // 主角骑士 (100x100/帧)
  soldier_idle: './assets/sprites/soldier_idle.png',
  soldier_walk: './assets/sprites/soldier_walk.png',
  soldier_attack1: './assets/sprites/soldier_attack1.png',
  soldier_attack2: './assets/sprites/soldier_attack2.png',
  soldier_attack3: './assets/sprites/soldier_attack3.png',
  soldier_hurt: './assets/sprites/soldier_hurt.png',
  soldier_death: './assets/sprites/soldier_death.png',
  arrow: './assets/sprites/arrow.png',

  // 兽人守门精英 / Boss (100x100/帧)
  orc_idle: './assets/sprites/orc_idle.png',
  orc_walk: './assets/sprites/orc_walk.png',
  orc_attack1: './assets/sprites/orc_attack1.png',
  orc_attack2: './assets/sprites/orc_attack2.png',
  orc_hurt: './assets/sprites/orc_hurt.png',
  orc_death: './assets/sprites/orc_death.png',

  // 基础怪物
  slime_blue: './assets/sprites/slime_blue.png',
  slime_red: './assets/sprites/slime_red.png',
  bat: './assets/sprites/bat.png',
  snake: './assets/sprites/snake.png',

  // 地形瓦片集
  tileset_forest: './assets/tiles/tileset_forest.png',
  tileset_snow: './assets/tiles/tileset_snow.png',
  tileset_lava: './assets/tiles/tileset_lava.png',

  // 视差背景
  bg_sky: './assets/bg/sky.png',
  bg_clouds: './assets/bg/clouds.png',
  bg_mountains_a: './assets/bg/mountains_a.png',
  bg_mountains_b: './assets/bg/mountains_b.png',
  bg_trees: './assets/bg/trees.png',
  bg_lava: './assets/bg/lava_bg.png',
  bg_ice: './assets/bg/ice_bg.png',

  // 场景装饰
  deco_tree: './assets/deco/tree.png',
  deco_tree_b: './assets/deco/tree_b.png',
  deco_bush: './assets/deco/bush.png',
  deco_rock: './assets/deco/rock.png',
  deco_lava: './assets/deco/lava.png',

  // 陷阱、交互机关与收集品
  spikes: './assets/objects/spikes.png',
  ice_spikes: './assets/objects/ice_spikes.png',
  saw: './assets/objects/saw.png',
  cannon: './assets/objects/cannon.png',
  fire_big: './assets/objects/fire_big.png',
  fire: './assets/objects/fire.png',
  crate: './assets/objects/crate.png',
  chest: './assets/objects/chest.png',
  bounce_pad: './assets/objects/bounce_pad.png',
  flag: './assets/objects/flag.png',
  coin_gold: './assets/objects/coin_gold.png',
  gem: './assets/objects/gem.png',
  heart: './assets/objects/heart.png',
  sign_arrow: './assets/objects/sign_arrow.png',

  // 粒子与特效
  fx_hit: './assets/fx/hit.png',
  fx_dust: './assets/fx/dust.png',
  fx_walk_dust: './assets/fx/walk_dust.png',
  fx_coin_collect: './assets/fx/coin_collect.png',
  fx_exclamation: './assets/fx/exclamation.png',
  fx_lightning: './assets/fx/lightning.png',
  fx_bomb_explosion: './assets/fx/bomb_explosion.png',
  fx_cannon_smoke: './assets/fx/cannon_smoke.png',
  fx_snow_particle: './assets/fx/snow_particle.png',

  // UI 精灵图
  ui: './assets/ui/ui.png',
} as const;

export type ImageKey = keyof typeof IMAGE_MANIFEST;

export const AUDIO_MANIFEST = {
  bgm_forest: './assets/audio/bgm_forest.mp3',
  bgm_keep: './assets/audio/bgm_keep.mp3',
  bgm_boss: './assets/audio/bgm_boss.mp3',
  sfx_sword: './assets/audio/sfx_sword.mp3',
  sfx_jump: './assets/audio/sfx_jump.wav',
  sfx_hurt: './assets/audio/sfx_hurt.wav',
  sfx_coin: './assets/audio/sfx_coin.wav',
  sfx_powerup: './assets/audio/sfx_powerup.wav',
  sfx_explosion: './assets/audio/sfx_explosion.wav',
  sfx_tap: './assets/audio/sfx_tap.wav',
  sfx_shoot: './assets/audio/sfx_shoot.mp3',
  sfx_saw: './assets/audio/sfx_saw.mp3',
} as const;

export type AudioKey = keyof typeof AUDIO_MANIFEST;

export class AssetLoader {
  private readonly images = new Map<ImageKey, HTMLImageElement>();
  public progress = 0;

  public async loadAll(onProgress?: (ratio: number) => void): Promise<void> {
    const entries = Object.entries(IMAGE_MANIFEST) as [ImageKey, string][];
    let loaded = 0;

    await Promise.all(
      entries.map(
        ([key, url]) =>
          new Promise<void>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              this.images.set(key, img);
              loaded++;
              this.progress = loaded / entries.length;
              onProgress?.(this.progress);
              resolve();
            };
            img.onerror = () => {
              reject(new Error(`图片资源加载失败: ${url}`));
            };
            img.src = url;
          })
      )
    );
  }

  public get(key: ImageKey): HTMLImageElement {
    const img = this.images.get(key);
    if (!img) {
      throw new Error(`未找到已加载的图片资源: ${key}`);
    }
    return img;
  }
}

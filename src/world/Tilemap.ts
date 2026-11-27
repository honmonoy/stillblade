import type { AssetLoader } from '../core/AssetLoader';
import { type LevelTheme, type Rect, TILE_SIZE } from '../core/Constants';

export type TileKind = 'empty' | 'solid' | 'platform' | 'lava';

interface DecoItem {
  kind: 'tree' | 'tree_b' | 'bush' | 'rock';
  x: number;
  y: number;
}

/**
 * 瓦片地图管理器
 * 负责解析 ASCII 地图、九宫格自动拼砖渲染、背景自然装饰生成与高速 AABB 碰撞检测
 */
export class Tilemap {
  public readonly cols: number;
  public readonly rows: number;
  public readonly width: number;
  public readonly height: number;
  private readonly tiles: TileKind[][];
  private readonly decos: DecoItem[] = [];
  private animTime = 0;

  /** Boss 房能量封锁门（击败精英后解除） */
  public arenaGateCol: number | null = null;
  public arenaGateActive = false;

  constructor(
    grid: string[],
    public readonly theme: LevelTheme
  ) {
    this.rows = grid.length;
    this.cols = Math.max(...grid.map((r) => r.length));
    this.width = this.cols * TILE_SIZE;
    this.height = this.rows * TILE_SIZE;

    this.tiles = [];
    for (let r = 0; r < this.rows; r++) {
      const row: TileKind[] = [];
      const line = grid[r] ?? '';
      for (let c = 0; c < this.cols; c++) {
        const ch = line[c] ?? '.';
        if (ch === '#') row.push('solid');
        else if (ch === '=') row.push('platform');
        else if (ch === '~') row.push('lava');
        else row.push('empty');
      }
      this.tiles.push(row);
    }

    this.generateDecorations();
  }

  /** 根据地形自动点缀树木、灌木和岩石，强化奇幻氛围而不干扰视线 */
  private generateDecorations(): void {
    for (let c = 2; c < this.cols - 2; c++) {
      for (let r = 2; r < this.rows - 1; r++) {
        if (this.tiles[r][c] === 'solid' && this.tiles[r - 1][c] === 'empty') {
          // 确定性伪随机，确保每次重玩景物一致
          const hash = (c * 73 + r * 37) % 19;
          const baseY = r * TILE_SIZE;
          const baseX = c * TILE_SIZE;
          if (this.theme === 'forest') {
            if (hash === 0 && c > 5 && c < 82) {
              this.decos.push({ kind: 'tree_b', x: baseX - 16, y: baseY - 64 });
            } else if (hash === 4 && c < 84) {
              this.decos.push({ kind: 'tree', x: baseX - 16, y: baseY - 48 });
            } else if (hash === 9) {
              this.decos.push({ kind: 'bush', x: baseX - 8, y: baseY - 16 });
            } else if (hash === 14) {
              this.decos.push({ kind: 'rock', x: baseX, y: baseY - 16 });
            }
          } else {
            // 余烬堡垒点缀暗石
            if (hash === 3 || hash === 12) {
              this.decos.push({ kind: 'rock', x: baseX, y: baseY - 16 });
            }
          }
          break; // 每列只在地表装饰一次
        }
      }
    }
  }

  public getTile(col: number, row: number): TileKind {
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) {
      return 'solid';
    }
    if (this.arenaGateActive && this.arenaGateCol !== null && col === this.arenaGateCol) {
      if (row >= 1 && row <= this.rows - 3) {
        return 'solid';
      }
    }
    return this.tiles[row][col];
  }

  public isSolid(col: number, row: number): boolean {
    return this.getTile(col, row) === 'solid';
  }

  public isPlatform(col: number, row: number): boolean {
    return this.getTile(col, row) === 'platform';
  }

  public isLavaAtRect(rect: Rect): boolean {
    const left = Math.floor(rect.x / TILE_SIZE);
    const right = Math.floor((rect.x + rect.w - 0.01) / TILE_SIZE);
    const top = Math.floor(rect.y / TILE_SIZE);
    const bottom = Math.floor((rect.y + rect.h - 0.01) / TILE_SIZE);
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        if (this.getTile(c, r) === 'lava') return true;
      }
    }
    return false;
  }

  /** 检测矩形是否与实心瓦片重叠 */
  public overlapsSolid(rect: Rect): boolean {
    const left = Math.floor(rect.x / TILE_SIZE);
    const right = Math.floor((rect.x + rect.w - 0.01) / TILE_SIZE);
    const top = Math.floor(rect.y / TILE_SIZE);
    const bottom = Math.floor((rect.y + rect.h - 0.01) / TILE_SIZE);
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        if (this.isSolid(c, r)) return true;
      }
    }
    return false;
  }

  /**
   * 轴分离移动与碰撞解析（保证不卡墙、不穿单向平台）
   */
  public moveAndCollide(
    rect: Rect,
    vx: number,
    vy: number,
    dt: number,
    ignorePlatforms = false
  ): {
    x: number;
    y: number;
    vx: number;
    vy: number;
    onGround: boolean;
    hitWall: boolean;
    hitCeiling: boolean;
  } {
    let x = rect.x + vx * dt;
    let y = rect.y;
    let outVx = vx;
    let outVy = vy;
    let hitWall = false;
    let hitCeiling = false;
    let onGround = false;

    // 1. 水平位移与实心瓦片解析
    if (vx !== 0) {
      const topRow = Math.floor((y + 0.5) / TILE_SIZE);
      const bottomRow = Math.floor((y + rect.h - 0.5) / TILE_SIZE);
      if (vx > 0) {
        const rightCol = Math.floor((x + rect.w) / TILE_SIZE);
        for (let r = topRow; r <= bottomRow; r++) {
          if (this.isSolid(rightCol, r)) {
            x = rightCol * TILE_SIZE - rect.w;
            outVx = 0;
            hitWall = true;
            break;
          }
        }
      } else {
        const leftCol = Math.floor(x / TILE_SIZE);
        for (let r = topRow; r <= bottomRow; r++) {
          if (this.isSolid(leftCol, r)) {
            x = (leftCol + 1) * TILE_SIZE;
            outVx = 0;
            hitWall = true;
            break;
          }
        }
      }
    }

    // 2. 垂直位移与实心瓦片 + 单向平台解析
    const prevBottom = y + rect.h;
    y += vy * dt;

    const leftCol = Math.floor((x + 0.5) / TILE_SIZE);
    const rightCol = Math.floor((x + rect.w - 0.5) / TILE_SIZE);

    if (vy >= 0) {
      const bottomRow = Math.floor((y + rect.h) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, bottomRow)) {
          y = bottomRow * TILE_SIZE - rect.h;
          outVy = 0;
          onGround = true;
          break;
        }
        if (
          !ignorePlatforms &&
          this.isPlatform(c, bottomRow) &&
          prevBottom <= bottomRow * TILE_SIZE + 2.5
        ) {
          y = bottomRow * TILE_SIZE - rect.h;
          outVy = 0;
          onGround = true;
          break;
        }
      }
    } else {
      const topRow = Math.floor(y / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, topRow)) {
          y = (topRow + 1) * TILE_SIZE;
          outVy = 0;
          hitCeiling = true;
          break;
        }
      }
    }

    return { x, y, vx: outVx, vy: outVy, onGround, hitWall, hitCeiling };
  }

  public update(dt: number): void {
    this.animTime += dt;
  }

  /** 渲染背景层自然装饰（位于角色后方） */
  public renderDecorations(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number,
    viewW: number
  ): void {
    for (const d of this.decos) {
      if (d.x + 64 < camX || d.x > camX + viewW) continue;
      const key =
        d.kind === 'tree'
          ? 'deco_tree'
          : d.kind === 'tree_b'
            ? 'deco_tree_b'
            : d.kind === 'bush'
              ? 'deco_bush'
              : 'deco_rock';
      const img = assets.get(key);
      ctx.save();
      ctx.globalAlpha = d.kind === 'rock' ? 0.92 : 0.85;
      ctx.drawImage(img, Math.round(d.x - camX), Math.round(d.y - camY));
      ctx.restore();
    }
  }

  /** 渲染九宫格自动拼砖地形、单向平台、动态岩浆与 Boss 能量屏障 */
  public render(
    ctx: CanvasRenderingContext2D,
    assets: AssetLoader,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number
  ): void {
    const sheet = assets.get(
      this.theme === 'forest'
        ? 'tileset_forest'
        : this.theme === 'snow'
          ? 'tileset_snow'
          : 'tileset_lava'
    );
    const startCol = Math.max(0, Math.floor(camX / TILE_SIZE) - 1);
    const endCol = Math.min(this.cols - 1, Math.ceil((camX + viewW) / TILE_SIZE) + 1);
    const startRow = Math.max(0, Math.floor(camY / TILE_SIZE) - 1);
    const endRow = Math.min(this.rows - 1, Math.ceil((camY + viewH) / TILE_SIZE) + 1);

    const lavaImg = assets.get('deco_lava');
    const lavaFrame = Math.floor(this.animTime * 6) % 8;

    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        const kind = this.tiles[r][c];
        const dx = Math.round(c * TILE_SIZE - camX);
        const dy = Math.round(r * TILE_SIZE - camY);

        if (kind === 'solid') {
          const [tx, ty] = this.pickSolidCell(c, r);
          ctx.drawImage(sheet, tx * 16, ty * 16, 16, 16, dx, dy, 16, 16);

          // 草地顶部自动点缀小草簇
          if (this.theme === 'forest' && r > 0 && this.tiles[r - 1][c] === 'empty') {
            const tuft = (c * 31 + r * 17) % 11;
            if (tuft === 0) {
              ctx.drawImage(sheet, 2 * 16, 0, 16, 16, dx, dy - 16, 16, 16);
            } else if (tuft === 5) {
              ctx.drawImage(sheet, 5 * 16, 0, 16, 16, dx, dy - 16, 16, 16);
            }
          }
        } else if (kind === 'platform') {
          const [tx, ty] = this.pickPlatformCell(c, r);
          ctx.drawImage(sheet, tx * 16, ty * 16, 16, 16, dx, dy, 16, 16);
        } else if (kind === 'lava') {
          const isSurface = r === 0 || this.tiles[r - 1][c] !== 'lava';
          if (isSurface) {
            // deco_lava 是 384x48 (每帧 48x48，取上半翻涌岩浆波浪)
            ctx.drawImage(lavaImg, lavaFrame * 48 + (c % 3) * 16, 0, 16, 16, dx, dy, 16, 16);
          } else {
            ctx.fillStyle = '#d94b2b';
            ctx.fillRect(dx, dy, 16, 16);
            ctx.fillStyle = '#f5842a';
            ctx.fillRect(dx + ((c * 5) % 10), dy + 4, 4, 2);
          }
        }
      }
    }

    // 渲染 Boss 房魔法光幕屏障
    if (this.arenaGateActive && this.arenaGateCol !== null) {
      const gx = Math.round(this.arenaGateCol * TILE_SIZE - camX);
      const pulse = 0.55 + Math.sin(this.animTime * 8) * 0.25;
      ctx.save();
      ctx.fillStyle = `rgba(218, 66, 98, ${pulse * 0.45})`;
      ctx.fillRect(gx + 3, Math.round(16 - camY), 10, (this.rows - 3) * TILE_SIZE);
      ctx.fillStyle = `rgba(255, 194, 122, ${pulse * 0.85})`;
      ctx.fillRect(gx + 7, Math.round(16 - camY), 2, (this.rows - 3) * TILE_SIZE);
      ctx.restore();
    }
  }

  private pickSolidCell(c: number, r: number): [number, number] {
    const up = r > 0 && this.tiles[r - 1][c] === 'solid';
    const down = r < this.rows - 1 && this.tiles[r + 1][c] === 'solid';
    const left = c > 0 && this.tiles[r][c - 1] === 'solid';
    const right = c < this.cols - 1 && this.tiles[r][c + 1] === 'solid';

    if (this.theme === 'forest') {
      if (!up) {
        if (!left && !right) return [8, 1];
        if (!left) return [2, 1];
        if (!right) return [5, 1];
        return (c + r) % 2 === 0 ? [3, 1] : [4, 1];
      }
      if (!down) {
        if (!left) return [1, 4];
        if (!right) return [6, 4];
        return (c % 2 === 0) ? [3, 4] : [4, 4];
      }
      if (!left) return [1, 3];
      if (!right) return [6, 3];
      // 内部岩土随机细微纹理
      const v = (c * 13 + r * 7) % 4;
      if (v === 0) return [3, 2];
      if (v === 1) return [4, 2];
      if (v === 2) return [3, 3];
      return [4, 3];
    }

    if (this.theme === 'snow') {
      if (!up) {
        if (!left && !right) return [7, 1];
        if (!left) return [2, 1];
        if (!right) return [4, 1];
        return [3, 1];
      }
      if (!down) {
        if (!left) return [1, 4];
        if (!right) return [5, 4];
        return [3, 4];
      }
      if (!left) return [1, 3];
      if (!right) return [5, 3];
      return (c + r) % 2 === 0 ? [3, 2] : [3, 3];
    }

    // Lava / Keep 瓦片集坐标
    if (!up) {
      if (!left && !right) return [9, 1];
      if (!left) return [2, 1];
      if (!right) return [4, 1];
      return [3, 1];
    }
    if (!down) {
      if (!left) return [1, 4];
      if (!right) return [5, 4];
      return [3, 4];
    }
    if (!left) return [1, 3];
    if (!right) return [5, 3];
    return (c + r) % 2 === 0 ? [3, 2] : [3, 3];
  }

  private pickPlatformCell(c: number, r: number): [number, number] {
    const left = c > 0 && this.tiles[r][c - 1] === 'platform';
    const right = c < this.cols - 1 && this.tiles[r][c + 1] === 'platform';

    if (this.theme === 'forest') {
      if (!left && !right) return [8, 1];
      if (!left) return [8, 3];
      if (!right) return [10, 3];
      return [9, 3];
    }
    if (this.theme === 'snow') {
      if (!left && !right) return [7, 1];
      if (!left) return [7, 3];
      if (!right) return [9, 3];
      return [8, 3];
    }
    if (!left && !right) return [9, 1];
    if (!left) return [11, 1];
    if (!right) return [13, 1];
    return [12, 1];
  }
}

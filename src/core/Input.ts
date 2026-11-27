import { GAME_HEIGHT, GAME_WIDTH } from './Constants';

/**
 * 键鼠 + 手机横屏手游（左手浮动摇杆 + 右手王者/原神扇形轮盘）双模输入管理器
 * - PC：A/D、Space/W、S 放流、Shift 冲刺、左键攻击/弹反、右键/Q 扔剑、1/2/3/滚轮切武器
 * - 手机：支持竖屏自动旋转 90° 强制横屏坐标映射；左手浮动摇杆（左右走/下滑放流/松手凝时）；
 *   右手大普攻键 + 冲刺/扔剑/跳扇形环；扔剑与远程射击支持王者荣耀式轮盘滑瞄！
 */

export type ActionName =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'jump'
  | 'attack'
  | 'throwWeapon'
  | 'dash'
  | 'weapon1'
  | 'weapon2'
  | 'weapon3'
  | 'weaponCycle'
  | 'pause'
  | 'confirm'
  | 'mute'
  | 'restart'
  | 'stage1'
  | 'stage2'
  | 'stage3'
  | 'stage4';

const KEY_BINDINGS: Record<ActionName, string[]> = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  jump: ['Space', 'KeyW', 'ArrowUp'],
  attack: ['KeyJ'],
  throwWeapon: ['KeyQ'],
  dash: ['ShiftLeft', 'ShiftRight'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  weaponCycle: [],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'Space'],
  mute: ['KeyM'],
  restart: ['KeyR'],
  stage1: ['F1'],
  stage2: ['F2'],
  stage3: ['F3'],
  stage4: ['F4'],
};

const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'Tab',
  'F1',
  'F2',
  'F3',
  'F4',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

interface WheelPointerState {
  el: HTMLElement;
  action: 'attack' | 'throwWeapon';
  startX: number;
  startY: number;
  dragged: boolean;
  fireOnRelease: boolean;
}

export class Input {
  private readonly downCodes = new Set<string>();
  private readonly pressedCodes = new Set<string>();
  private readonly releasedCodes = new Set<string>();
  private readonly actionBuffers = new Map<ActionName, number>();

  // 虚拟按键多点触控状态
  private readonly virtualDown = new Map<ActionName, number>();
  private readonly virtualPressed = new Set<ActionName>();
  private readonly virtualReleased = new Set<ActionName>();
  private readonly activeTouchPointers = new Map<number, { el: HTMLElement; action: ActionName }>();

  // 左手虚拟摇杆状态
  private joyPointerId: number | null = null;
  private joyStartX = 0;
  private joyStartY = 0;
  private joyLeftActive = false;
  private joyRightActive = false;
  private joyDownActive = false;
  private joyZoneEl: HTMLElement | null = null;
  private joyBaseEl: HTMLElement | null = null;
  private joyKnobEl: HTMLElement | null = null;

  // 右手王者荣耀式轮盘滑瞄状态
  private readonly wheelPointers = new Map<number, WheelPointerState>();
  /** 当前是否正在按住轮盘拖动瞄准（用于绘制主角瞄准预览线） */
  public wheelAimActive = false;
  /** 轮盘当前瞄准弧度 */
  public wheelAimAngle = 0;
  /** 松手后保留轮盘瞄准方向的时间（确保释放当帧武器沿该方向飞出） */
  public wheelAimHoldTimer = 0;
  /** 轮盘瞄准颜色主题（金色=扔剑，青色=远程射击） */
  public wheelAimColor = '#ffd166';
  /** 由 Game 同步：当前主攻击键是否为弓/法杖（远程时启用轮盘滑瞄，近战时按下瞬发零延迟） */
  public touchAttackUsesWheel = false;

  private mouseLeftDown = false;
  private mouseLeftPressed = false;
  private mouseRightPressed = false;
  private wheelDir: -1 | 0 | 1 = 0;
  private anyInteractionQueued = false;

  /** 是否已进入触屏模式 */
  public isTouchMode = false;
  /** 用户是否最近主动点击过画布指定瞄准点 */
  public touchAimTimer = 0;

  /** 鼠标 / 触控点在 384×216 虚拟画布内的精准坐标 */
  public mouseX = GAME_WIDTH * 0.65;
  public mouseY = GAME_HEIGHT * 0.5;
  public hasMousePos = false;

  constructor(private readonly targetEl: HTMLElement) {
    if (window.matchMedia('(pointer: coarse)').matches) {
      this.enableTouchMode();
    }

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.targetEl.addEventListener('pointerdown', this.handlePointerDown);
    this.targetEl.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.targetEl.addEventListener('wheel', this.handleWheel, { passive: false });
    this.targetEl.addEventListener('contextmenu', this.handleContextMenu);

    this.bindTouchControls();
  }

  private isForceLandscape(): boolean {
    return document.body.classList.contains('force-landscape');
  }

  /** 将屏幕物理位移转换为当前横屏逻辑坐标系位移（完美兼容 90° 强制横屏） */
  private screenDeltaToLocal(dxScreen: number, dyScreen: number): { dx: number; dy: number } {
    if (this.isForceLandscape()) {
      return { dx: dyScreen, dy: -dxScreen };
    }
    return { dx: dxScreen, dy: dyScreen };
  }

  private enableTouchMode(): void {
    if (this.isTouchMode) return;
    this.isTouchMode = true;
    document.body.classList.add('is-touch');
    window.dispatchEvent(new Event('resize'));
  }

  private disableTouchMode(): void {
    if (!this.isTouchMode) return;
    this.isTouchMode = false;
    this.touchAimTimer = 0;
    this.wheelAimActive = false;
    this.wheelAimHoldTimer = 0;
    document.body.classList.remove('is-touch');
    document.body.classList.remove('force-landscape');
    window.dispatchEvent(new Event('resize'));
  }

  private setVirtualHold(action: ActionName, active: boolean): void {
    const prev = this.virtualDown.get(action) ?? 0;
    if (active) {
      if (prev === 0) {
        this.virtualPressed.add(action);
      }
      this.virtualDown.set(action, Math.max(1, prev));
    } else if (prev > 0) {
      this.virtualDown.delete(action);
      this.virtualReleased.add(action);
    }
  }

  private bindTouchControls(): void {
    const container = document.getElementById('touch-controls');
    if (!container) return;

    // 1. 普通瞬发虚拟按键（跳、冲刺、切武器、重开、暂停、静音）
    const buttons = container.querySelectorAll<HTMLElement>('[data-action]');
    buttons.forEach((btn) => {
      const action = btn.dataset.action as ActionName | undefined;
      if (!action) return;

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.enableTouchMode();
        this.anyInteractionQueued = true;
        btn.setPointerCapture?.(e.pointerId);
        this.pressVirtualAction(e.pointerId, btn, action);
      });

      const release = (e: PointerEvent) => {
        if (!this.activeTouchPointers.has(e.pointerId)) return;
        e.preventDefault();
        this.releaseVirtualPointer(e.pointerId);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
    });

    // 2. 左手王者荣耀/原神风格浮动虚拟摇杆
    this.joyZoneEl = document.getElementById('joy-zone');
    this.joyBaseEl = document.getElementById('joy-base');
    this.joyKnobEl = document.getElementById('joy-knob');

    if (this.joyZoneEl && this.joyBaseEl && this.joyKnobEl) {
      this.joyZoneEl.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.enableTouchMode();
        this.anyInteractionQueued = true;
        if (this.joyPointerId !== null) return;

        this.joyPointerId = e.pointerId;
        this.joyStartX = e.clientX;
        this.joyStartY = e.clientY;
        this.joyZoneEl!.setPointerCapture?.(e.pointerId);

        // 将浮动摇杆底座瞬间跟随至大拇指落点（限制在安全区内）
        const zRect = this.joyZoneEl!.getBoundingClientRect();
        const zoneW = this.isForceLandscape() ? zRect.height : zRect.width;
        const zoneH = this.isForceLandscape() ? zRect.width : zRect.height;
        const localX = this.isForceLandscape() ? e.clientY - zRect.top : e.clientX - zRect.left;
        const localY = this.isForceLandscape() ? zRect.right - e.clientX : e.clientY - zRect.top;

        const baseR = 56;
        const clampedX = Math.max(baseR + 6, Math.min(zoneW - baseR - 6, localX));
        const clampedY = Math.max(baseR + 6, Math.min(zoneH - baseR - 6, localY));

        this.joyBaseEl!.style.left = `${clampedX - baseR}px`;
        this.joyBaseEl!.style.bottom = `${zoneH - clampedY - baseR}px`;
        this.joyBaseEl!.classList.add('active');
        this.joyKnobEl!.style.transform = 'translate(0px, 0px)';
      });

      this.joyZoneEl.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        this.updateJoystickFromPointer(e.clientX, e.clientY);
      });

      const endJoy = (e: PointerEvent) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        this.resetJoystick();
      };
      this.joyZoneEl.addEventListener('pointerup', endJoy);
      this.joyZoneEl.addEventListener('pointercancel', endJoy);
    }

    // 3. 右手王者荣耀式轮盘滑瞄按钮（扔剑 + 普攻/远程射击）
    const wheelButtons = container.querySelectorAll<HTMLElement>('[data-wheel-action]');
    wheelButtons.forEach((btn) => {
      const action = btn.dataset.wheelAction as 'attack' | 'throwWeapon' | undefined;
      if (!action) return;

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.enableTouchMode();
        this.anyInteractionQueued = true;
        btn.setPointerCapture?.(e.pointerId);
        btn.classList.add('active');

        const fireOnRelease = action === 'throwWeapon' || this.touchAttackUsesWheel;
        this.wheelPointers.set(e.pointerId, {
          el: btn,
          action,
          startX: e.clientX,
          startY: e.clientY,
          dragged: false,
          fireOnRelease,
        });

        // 近战挥剑/飞踢：零延迟按下即触发！
        if (!fireOnRelease) {
          this.virtualPressed.add(action);
        }
      });

      btn.addEventListener('pointermove', (e) => {
        const st = this.wheelPointers.get(e.pointerId);
        if (!st) return;
        e.preventDefault();

        const { dx, dy } = this.screenDeltaToLocal(e.clientX - st.startX, e.clientY - st.startY);
        const dist = Math.hypot(dx, dy);
        if (dist >= 12) {
          st.dragged = true;
          this.wheelAimActive = st.fireOnRelease;
          this.wheelAimAngle = Math.atan2(dy, dx);
          this.wheelAimHoldTimer = 0.28;
          this.wheelAimColor = st.action === 'throwWeapon' ? '#ffd166' : '#72efdd';
          st.el.classList.add('aiming');
        }
      });

      const endWheel = (e: PointerEvent) => {
        const st = this.wheelPointers.get(e.pointerId);
        if (!st) return;
        e.preventDefault();
        this.wheelPointers.delete(e.pointerId);
        st.el.classList.remove('active', 'aiming');

        if (st.fireOnRelease) {
          if (st.dragged) {
            this.wheelAimHoldTimer = 0.25;
          } else {
            // 轻点不拖：清除手动覆盖，交给自动锁敌瞬发！
            this.wheelAimHoldTimer = 0;
          }
          this.virtualPressed.add(st.action);
        }

        if (this.wheelPointers.size === 0) {
          this.wheelAimActive = false;
        }
      };

      btn.addEventListener('pointerup', endWheel);
      btn.addEventListener('pointercancel', endWheel);
    });
  }

  private updateJoystickFromPointer(clientX: number, clientY: number): void {
    const maxR = 40;
    const { dx, dy } = this.screenDeltaToLocal(clientX - this.joyStartX, clientY - this.joyStartY);
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(maxR, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.01 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0.01 ? Math.sin(angle) * clampedDist : 0;

    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
    }

    const nx = kx / maxR;
    const ny = ky / maxR;

    const nextLeft = nx < -0.24;
    const nextRight = nx > 0.24;
    const nextDown = ny > 0.45 && Math.abs(nx) < 0.75;

    if (nextLeft !== this.joyLeftActive) {
      this.joyLeftActive = nextLeft;
      this.setVirtualHold('left', nextLeft);
    }
    if (nextRight !== this.joyRightActive) {
      this.joyRightActive = nextRight;
      this.setVirtualHold('right', nextRight);
    }
    if (nextDown !== this.joyDownActive) {
      this.joyDownActive = nextDown;
      this.setVirtualHold('down', nextDown);
    }

    if (this.joyBaseEl) {
      this.joyBaseEl.classList.toggle('dir-left', nextLeft);
      this.joyBaseEl.classList.toggle('dir-right', nextRight);
      this.joyBaseEl.classList.toggle('flow-active', nextDown);
    }
  }

  private resetJoystick(): void {
    this.joyPointerId = null;
    if (this.joyLeftActive) {
      this.joyLeftActive = false;
      this.setVirtualHold('left', false);
    }
    if (this.joyRightActive) {
      this.joyRightActive = false;
      this.setVirtualHold('right', false);
    }
    if (this.joyDownActive) {
      this.joyDownActive = false;
      this.setVirtualHold('down', false);
    }
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = 'translate(0px, 0px)';
    }
    if (this.joyBaseEl) {
      this.joyBaseEl.style.left = '';
      this.joyBaseEl.style.bottom = '';
      this.joyBaseEl.classList.remove('active', 'dir-left', 'dir-right', 'flow-active');
    }
  }

  private pressVirtualAction(pointerId: number, el: HTMLElement, action: ActionName): void {
    if (this.activeTouchPointers.has(pointerId)) return;
    this.activeTouchPointers.set(pointerId, { el, action });
    el.classList.add('active');

    const prevCount = this.virtualDown.get(action) ?? 0;
    this.virtualDown.set(action, prevCount + 1);
    if (prevCount === 0) {
      this.virtualPressed.add(action);
    }
  }

  private releaseVirtualPointer(pointerId: number): void {
    const entry = this.activeTouchPointers.get(pointerId);
    if (!entry) return;
    this.activeTouchPointers.delete(pointerId);
    entry.el.classList.remove('active');

    const prevCount = this.virtualDown.get(entry.action) ?? 0;
    const nextCount = Math.max(0, prevCount - 1);
    if (nextCount === 0) {
      this.virtualDown.delete(entry.action);
      this.virtualReleased.add(entry.action);
    } else {
      this.virtualDown.set(entry.action, nextCount);
    }
  }

  private updateMouseCoords(e: PointerEvent): void {
    const rect = this.targetEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    if (this.isForceLandscape()) {
      // 顺时针旋转 90° 后：本地 +X 沿物理 +Y，本地 +Y 沿物理 -X
      this.mouseX = ((e.clientY - rect.top) / rect.height) * GAME_WIDTH;
      this.mouseY = ((rect.right - e.clientX) / rect.width) * GAME_HEIGHT;
    } else {
      this.mouseX = ((e.clientX - rect.left) / rect.width) * GAME_WIDTH;
      this.mouseY = ((e.clientY - rect.top) / rect.height) * GAME_HEIGHT;
    }
    this.hasMousePos = true;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }
    if (!this.downCodes.has(e.code)) {
      this.pressedCodes.add(e.code);
      this.anyInteractionQueued = true;
    }
    this.downCodes.add(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.downCodes.has(e.code)) {
      this.releasedCodes.add(e.code);
    }
    this.downCodes.delete(e.code);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') this.enableTouchMode();
    this.updateMouseCoords(e);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.enableTouchMode();
      this.touchAimTimer = 2.0;
    } else if (e.pointerType === 'mouse') {
      this.disableTouchMode();
    }
    this.updateMouseCoords(e);
    this.anyInteractionQueued = true;
    if (e.button === 0 || e.pointerType === 'touch') {
      this.mouseLeftDown = true;
      this.mouseLeftPressed = true;
    } else if (e.button === 2) {
      this.mouseRightPressed = true;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.joyPointerId) {
      this.resetJoystick();
    }
    if (this.activeTouchPointers.has(e.pointerId)) {
      this.releaseVirtualPointer(e.pointerId);
    }
    if (e.button === 0 || e.pointerType === 'touch') {
      this.mouseLeftDown = false;
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.deltaY > 0) this.wheelDir = 1;
    else if (e.deltaY < 0) this.wheelDir = -1;
    this.anyInteractionQueued = true;
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleBlur = (): void => {
    this.downCodes.clear();
    this.pressedCodes.clear();
    this.releasedCodes.clear();
    this.actionBuffers.clear();
    this.resetJoystick();
    for (const pid of [...this.activeTouchPointers.keys()]) {
      this.releaseVirtualPointer(pid);
    }
    for (const st of this.wheelPointers.values()) {
      st.el.classList.remove('active', 'aiming');
    }
    this.wheelPointers.clear();
    this.wheelAimActive = false;
    this.wheelAimHoldTimer = 0;
    this.virtualDown.clear();
    this.virtualPressed.clear();
    this.virtualReleased.clear();
    this.mouseLeftDown = false;
    this.mouseLeftPressed = false;
    this.mouseRightPressed = false;
    this.wheelDir = 0;
  };

  public updateBuffers(dt: number): void {
    if (this.touchAimTimer > 0) this.touchAimTimer = Math.max(0, this.touchAimTimer - dt);
    if (!this.wheelAimActive && this.wheelAimHoldTimer > 0) {
      this.wheelAimHoldTimer = Math.max(0, this.wheelAimHoldTimer - dt);
    }
    for (const [action, timeLeft] of this.actionBuffers.entries()) {
      const next = timeLeft - dt;
      if (next <= 0) {
        this.actionBuffers.delete(action);
      } else {
        this.actionBuffers.set(action, next);
      }
    }
  }

  public captureActionBuffer(action: ActionName, windowSec: number): void {
    if (this.justPressed(action)) {
      this.actionBuffers.set(action, windowSec);
    }
  }

  public consumeBuffer(action: ActionName): boolean {
    if ((this.actionBuffers.get(action) ?? 0) > 0) {
      this.actionBuffers.delete(action);
      return true;
    }
    return false;
  }

  public consumeWheelDir(): -1 | 0 | 1 {
    if (this.virtualPressed.has('weaponCycle')) {
      this.virtualPressed.delete('weaponCycle');
      return 1;
    }
    const d = this.wheelDir;
    this.wheelDir = 0;
    return d;
  }

  public endFrame(): void {
    this.pressedCodes.clear();
    this.releasedCodes.clear();
    this.virtualPressed.clear();
    this.virtualReleased.clear();
    this.mouseLeftPressed = false;
    this.mouseRightPressed = false;
    this.wheelDir = 0;
    this.anyInteractionQueued = false;
  }

  public isDown(action: ActionName): boolean {
    if ((this.virtualDown.get(action) ?? 0) > 0) return true;
    if (action === 'attack' && this.mouseLeftDown && !this.isTouchMode) return true;
    return KEY_BINDINGS[action].some((code) => this.downCodes.has(code));
  }

  public justPressed(action: ActionName): boolean {
    if (this.virtualPressed.has(action)) return true;
    if (action === 'attack' && this.mouseLeftPressed && !this.isTouchMode) return true;
    if (action === 'throwWeapon' && this.mouseRightPressed) return true;
    return KEY_BINDINGS[action].some((code) => this.pressedCodes.has(code));
  }

  public justReleased(action: ActionName): boolean {
    if (this.virtualReleased.has(action)) return true;
    return KEY_BINDINGS[action].some((code) => this.releasedCodes.has(code));
  }

  public isMouseLeftDown(): boolean {
    return this.mouseLeftDown;
  }

  public consumeClick(): boolean {
    if (this.mouseLeftPressed) {
      this.mouseLeftPressed = false;
      return true;
    }
    return false;
  }

  public hasAnyInteraction(): boolean {
    return this.anyInteractionQueued;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.targetEl.removeEventListener('pointerdown', this.handlePointerDown);
    this.targetEl.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.targetEl.removeEventListener('wheel', this.handleWheel);
    this.targetEl.removeEventListener('contextmenu', this.handleContextMenu);
  }
}

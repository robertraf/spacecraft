/**
 * @fileoverview Merges keyboard, mouse and touch into one set of controls.
 *
 * On desktop the mouse is captured with Pointer Lock. Where the browser does
 * not allow that (some embedded views), dragging looks around instead.
 *
 * @module input
 */

export type InputAction = 'interact' | 'warp';
export type HoldButton = 'dig' | 'jump' | 'boost';

const LOOK_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Touch drags are slower than mouse sweeps, so they count for more. */
const TOUCH_LOOK_SCALE = 2.2;

export class Input {
  /** Look movement since the last frame, in pixels. */
  lookX = 0;
  lookY = 0;
  readonly stick = { x: 0, y: 0 };

  private readonly keys = new Set<string>();
  private readonly held = new Set<HoldButton>();
  private readonly actions: InputAction[] = [];
  private readonly abort = new AbortController();
  private active = false;
  private everLocked = false;
  private dragMode = false;
  private lookPointer: { id: number; x: number; y: number } | null = null;

  constructor(
    private readonly surface: HTMLElement,
    private readonly onLockChange: (locked: boolean) => void,
  ) {
    const options = { signal: this.abort.signal };
    window.addEventListener('keydown', this.onKeyDown, options);
    window.addEventListener('keyup', event => this.keys.delete(event.code), options);
    window.addEventListener('blur', () => this.release(), options);
    document.addEventListener('pointerlockchange', this.onPointerLockChange, options);
    document.addEventListener('pointerlockerror', this.onLockFailed, options);
    document.addEventListener('mousemove', this.onMouseMove, options);
    surface.addEventListener('pointerdown', this.onPointerDown, options);
    window.addEventListener('pointermove', this.onPointerMove, options);
    window.addEventListener('pointerup', this.onPointerUp, options);
    window.addEventListener('pointercancel', this.onPointerUp, options);
    surface.addEventListener('contextmenu', event => event.preventDefault(), options);
  }

  /** Only an active input moves the player. */
  setActive(active: boolean): void {
    this.active = active;
    if (!active) this.release();
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Turns the view as a drag would, for controls that also aim. */
  drag(x: number, y: number): void {
    if (!this.active) return;
    this.lookX += x * TOUCH_LOOK_SCALE;
    this.lookY += y * TOUCH_LOOK_SCALE;
  }

  /** Captures the mouse. Call it from a user gesture. */
  capture(touch: boolean): void {
    if (touch || this.dragMode || document.pointerLockElement === this.surface) {
      this.onLockChange(true);
      return;
    }
    if (!this.surface.requestPointerLock) {
      this.onLockFailed();
      return;
    }
    // Older browsers return undefined and report through pointerlockerror.
    void Promise.resolve(this.surface.requestPointerLock()).catch(this.onLockFailed);
  }

  freeMouse(): void {
    if (document.pointerLockElement === this.surface) document.exitPointerLock();
  }

  hold(button: HoldButton, down: boolean): void {
    if (down) this.held.add(button);
    else this.held.delete(button);
  }

  trigger(action: InputAction): void {
    if (this.active) this.actions.push(action);
  }

  takeActions(): InputAction[] {
    return this.actions.splice(0);
  }

  takeLook(): { x: number; y: number } {
    const look = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return look;
  }

  get moveX(): number {
    return this.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft'], this.stick.x);
  }

  get moveY(): number {
    return this.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown'], this.stick.y);
  }

  get digging(): boolean {
    return this.held.has('dig');
  }

  get jumping(): boolean {
    return this.held.has('jump') || this.keys.has('Space');
  }

  get boosting(): boolean {
    return this.held.has('boost') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  dispose(): void {
    this.abort.abort();
    this.freeMouse();
  }

  private axis(positive: string[], negative: string[], stick: number): number {
    const keys = Number(positive.some(k => this.keys.has(k))) - Number(negative.some(k => this.keys.has(k)));
    return Math.max(-1, Math.min(1, keys + stick));
  }

  private release(): void {
    this.keys.clear();
    this.held.clear();
    this.actions.length = 0;
    this.stick.x = 0;
    this.stick.y = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.lookPointer = null;
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (!this.active || event.metaKey || event.ctrlKey) return;
    if (LOOK_KEYS.has(event.code)) event.preventDefault();
    if (event.repeat) return;
    this.keys.add(event.code);
    if (event.code === 'KeyE') this.trigger('interact');
    if (event.code === 'KeyF') this.trigger('warp');
  };

  private readonly onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.surface;
    if (locked) this.everLocked = true;
    this.onLockChange(locked);
  };

  // Browsers refuse to lock again right after Esc. That is not a reason to
  // give up on pointer lock, so only a first failure switches to dragging.
  private readonly onLockFailed = () => {
    if (this.everLocked || this.dragMode) return;
    this.dragMode = true;
    this.onLockChange(true);
  };

  private readonly onMouseMove = (event: MouseEvent) => {
    if (!this.active || document.pointerLockElement !== this.surface) return;
    this.lookX += event.movementX;
    this.lookY += event.movementY;
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    if (!this.active) return;
    if (event.pointerType === 'mouse' && event.button === 0) this.hold('dig', true);
    if (document.pointerLockElement !== this.surface && !this.lookPointer) {
      this.lookPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (!this.active || this.lookPointer?.id !== event.pointerId) return;
    const scale = event.pointerType === 'touch' ? TOUCH_LOOK_SCALE : 1;
    this.lookX += (event.clientX - this.lookPointer.x) * scale;
    this.lookY += (event.clientY - this.lookPointer.y) * scale;
    this.lookPointer.x = event.clientX;
    this.lookPointer.y = event.clientY;
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') this.hold('dig', false);
    if (this.lookPointer?.id === event.pointerId) this.lookPointer = null;
  };
}

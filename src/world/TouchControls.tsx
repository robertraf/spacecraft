/**
 * @fileoverview On-screen stick and buttons. Dragging anywhere else looks around.
 *
 * @module TouchControls
 */

import { useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { HoldButton, Input } from './engine/input';
import type { HudStore } from './Hud';

const STICK_RANGE = 46;

interface TouchControlsProps {
  store: HudStore;
  getInput: () => Input | null;
}

export default function TouchControls({ store, getInput }: TouchControlsProps) {
  const { t } = useTranslation();
  const phase = useSyncExternalStore(store.subscribe, () => store.get()?.phase);
  const blink = useSyncExternalStore(store.subscribe, () => store.get()?.battle?.blink ?? null);
  const knob = useRef<HTMLDivElement>(null);
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);
  const aim = useRef({ x: 0, y: 0 });

  const moveStick = (x: number, y: number) => {
    const length = Math.hypot(x, y);
    const scale = length > STICK_RANGE ? STICK_RANGE / length : 1;
    if (knob.current) knob.current.style.transform = `translate(${x * scale}px, ${y * scale}px)`;
    const input = getInput();
    if (!input) return;
    input.stick.x = (x * scale) / STICK_RANGE;
    input.stick.y = (-y * scale) / STICK_RANGE;
  };

  const release = (event: React.PointerEvent) => {
    if (origin.current?.id !== event.pointerId) return;
    origin.current = null;
    moveStick(0, 0);
  };

  const holdProps = (button: HoldButton) => ({
    onPointerDown: (event: React.PointerEvent) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      getInput()?.hold(button, true);
    },
    onPointerUp: () => getInput()?.hold(button, false),
    onPointerCancel: () => getInput()?.hold(button, false),
  });

  const fire = holdProps('dig');
  /** One thumb fires and aims: sliding on the button turns the ship. */
  const fireProps = {
    ...fire,
    onPointerDown: (event: React.PointerEvent) => {
      aim.current = { x: event.clientX, y: event.clientY };
      fire.onPointerDown(event);
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      getInput()?.drag(event.clientX - aim.current.x, event.clientY - aim.current.y);
      aim.current = { x: event.clientX, y: event.clientY };
    },
  };

  // The ship flies itself through takeoffs, landings and jumps.
  if (phase !== 'surface' && phase !== 'space' && phase !== 'battle') return null;

  return (
    <div className="touch-controls">
      <div
        className="touch-stick"
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
          origin.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={event => {
          if (origin.current?.id !== event.pointerId) return;
          moveStick(event.clientX - origin.current.x, event.clientY - origin.current.y);
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <div ref={knob} />
      </div>
      <div className="touch-buttons">
        {phase !== 'battle' && <button {...holdProps('boost')}>{t('world.touch.boost')}</button>}
        {phase === 'battle' && (
          <>
            {blink !== null && (
              <button disabled={blink < 1} onPointerDown={() => getInput()?.trigger('warp')}>
                {t('battle3d.blink')}
              </button>
            )}
            <button className="primary" {...fireProps}>{t('battle3d.fire')}</button>
          </>
        )}
        {phase === 'surface' && (
          <>
            <button {...holdProps('jump')}>{t('world.touch.jump')}</button>
            <button className="primary" {...holdProps('dig')}>{t('world.touch.dig')}</button>
          </>
        )}
      </div>
    </div>
  );
}

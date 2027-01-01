/**
 * @fileoverview Everything the cockpit battle shows over the 3D view: the
 * briefing before it, the HUD during it, and the screen between waves.
 *
 * @module BattleScreens
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { INVENTORY_SIZE, ITEMS } from '../data/gameData';
import { useGame } from '../context/useGame';
import { loadBestScore } from './battleScore';
import type { HudStore } from './Hud';
import type { BattleHud as BattleHudState } from './engine/WorldEngine';

/** Equipment that helps in a fight, in crafting order. */
const BATTLE_GEAR = [
  'space-pickaxe',
  'scanner',
  'electric-pickaxe',
  'jetpack',
  'shield-gen',
  'quantum-drill',
  'warp-drive',
];

export function BattleBriefing({ store, onStart }: { store: HudStore; onStart: () => void }) {
  const { t } = useTranslation();
  const { currentPlanet, equipment, inventory } = useGame();
  const canStart = useSyncExternalStore(store.subscribe, () => {
    const phase = store.get()?.phase;
    return phase === 'surface' || phase === 'space';
  });
  const best = loadBestScore();
  const isFull = Object.values(inventory).reduce((sum, n) => sum + n, 0) >= INVENTORY_SIZE;
  const planet = t(`planets.${currentPlanet.id}.name`);

  return (
    <div className="briefing">
      <div>
        <h4>{t('battle3d.title', { planet })}</h4>
        <p>{t('battle3d.intro', { planet })}</p>
      </div>
      <ul className="briefing-loot" aria-label={t('battle3d.loot')}>
        {currentPlanet.resources.map(id => (
          <li key={id}>{ITEMS[id].emoji} {t(`items.${id}.name`)}</li>
        ))}
      </ul>
      {isFull && <p className="briefing-warning">{t('battle3d.cargoFull')}</p>}
      <div className="briefing-start">
        <button className="primary" onClick={onStart} disabled={!canStart}>{t('battle3d.start')}</button>
        {best > 0 && <span>{t('battle3d.best', { score: best })}</span>}
        {!canStart && <span>{t('battle3d.wait')}</span>}
      </div>
      <h5>{t('battle3d.gear')}</h5>
      <ul className="briefing-gear">
        {BATTLE_GEAR.map(id => (
          <li key={id} className={equipment.includes(id) ? 'equipped' : ''}>
            <span aria-hidden>{ITEMS[id].emoji}</span>
            <strong>{t(`items.${id}.name`)}</strong>
            <span>{t(`battle3d.bonus.${id}`)}</span>
            {equipment.includes(id) && <em>{t('battle3d.equipped')}</em>}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface BattleHudProps {
  hud: BattleHudState;
  planetName: string;
  touch: boolean;
  onPause: () => void;
}

export function BattleHud({ hud, planetName, touch, onPause }: BattleHudProps) {
  const { t } = useTranslation();
  const isNew = hud.wave === 1 && hud.score === 0;
  return (
    <div className="hud">
      <div className="hud-place">
        <strong>{t('battle3d.wave', { wave: hud.wave })}</strong>
        <span>{planetName}</span>
        <span>{t('battle3d.enemies', { count: hud.enemies })}</span>
      </div>
      <div className="hud-meters">
        <div className={`hud-hull ${hud.hull <= 1 ? 'warn' : ''}`}>
          <span>{t('battle3d.hull')}</span>
          <span role="img" aria-label={t('world.charges', { count: hud.hull, max: hud.maxHull })}>
            {Array.from({ length: hud.maxHull }, (_, i) => <i key={i} className={i < hud.hull ? 'full' : ''} />)}
          </span>
        </div>
        <span>{t('battle3d.score', { score: hud.score })}</span>
        {hud.blink !== null && !touch && (
          <div className="hud-meter">
            <span><kbd>F</kbd> {t('battle3d.blink')}</span>
            <div><i style={{ transform: `scaleX(${hud.blink})` }} /></div>
          </div>
        )}
      </div>
      <div className={`reticle ${hud.hasTarget ? 'on-target' : ''}`}>
        {hud.arrow !== null && <i style={{ transform: `rotate(${hud.arrow}rad) translateY(-62px)` }}>▲</i>}
      </div>
      {isNew && (
        <div className="battle-help">
          <p>{t(touch ? 'battle3d.helpTouch' : 'battle3d.help')}</p>
        </div>
      )}
      {touch && (
        <button className="hud-pause" onClick={onPause} aria-label={t('battle3d.pause')}>
          <svg viewBox="0 0 24 24" aria-hidden><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
        </button>
      )}
    </div>
  );
}

export interface BattleState {
  stage: 'fighting' | 'cleared' | 'lost';
  wave: number;
  wavesCleared: number;
  score: number;
}

interface BattleOverlayProps {
  battle: BattleState;
  onContinue: () => void;
  onLeave: () => void;
}

/** Shown when a wave ends, and when the player pauses a fight. */
export function BattleOverlay({ battle, onContinue, onLeave }: BattleOverlayProps) {
  const { t } = useTranslation();
  const { stage, wave, wavesCleared, score } = battle;
  const section = useRef<HTMLElement>(null);
  // The buttons are not focused, because the player may still be holding Space to fire.
  useEffect(() => section.current?.focus(), []);

  const title = {
    fighting: t('world.paused'),
    cleared: t('battle3d.cleared', { wave }),
    lost: t('battle3d.lost'),
  }[stage];
  const leave = wavesCleared > 0 ? t('battle3d.collect') : t(stage === 'lost' ? 'battle3d.back' : 'battle3d.retreat');

  return (
    <div className="battle-overlay">
      <section ref={section} tabIndex={-1} aria-label={title}>
        <h2>{title}</h2>
        {stage !== 'fighting' && <p>{t('battle3d.score', { score })}</p>}
        <p>{t(wavesCleared > 0 ? 'battle3d.reward' : 'battle3d.noReward', { count: wavesCleared })}</p>
        <div>
          {stage !== 'lost' && (
            <button className="primary" onClick={onContinue}>
              {stage === 'cleared' ? t('battle3d.next', { wave: wave + 1 }) : t('world.resume')}
            </button>
          )}
          <button className={stage === 'lost' ? 'primary' : ''} onClick={onLeave}>{leave}</button>
        </div>
      </section>
    </div>
  );
}

/**
 * @fileoverview Heads-up display of the first-person world. It updates ten
 * times a second from the engine, apart from the rest of the UI.
 *
 * @module Hud
 */

import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { INVENTORY_SIZE, ITEMS, RARITY_COLORS, RECIPES } from '../data/gameData';
import { PLANET_HAZARDS, hazardChance } from '../data/hazardData';
import { useGame } from '../context/useGame';
import { BattleHud } from './BattleScreens';
import GoalTracker from './GoalTracker';
import type { Hud as HudState } from './engine/WorldEngine';

export class HudStore {
  private state: HudState | null = null;
  private readonly listeners = new Set<() => void>();

  readonly set = (state: HudState) => {
    this.state = state;
    for (const listener of this.listeners) listener();
  };

  readonly get = () => this.state;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

interface HudProps {
  store: HudStore;
  touch: boolean;
  onInteract: () => void;
  onWarp: () => void;
  onPause: () => void;
}

type HintKey = 'firstDeposit' | 'takeOff' | 'fly' | 'craft';

export default function Hud({ store, touch, onInteract, onWarp, onPause }: HudProps) {
  const hud = useSyncExternalStore(store.subscribe, store.get);
  const { t } = useTranslation();
  const { inventory, equipment, stats, craftedItems, currentPlanet, canCraft } = useGame();
  if (!hud) return null;

  const { phase } = hud;
  const onFoot = phase === 'surface';
  const inSpace = phase === 'space';
  const planetName = (id: string) => t(`planets.${id}.name`);
  if (hud.battle) {
    return <BattleHud hud={hud.battle} planetName={planetName(hud.planetId)} touch={touch} onPause={onPause} />;
  }

  const cargo = Object.values(inventory).reduce((sum, n) => sum + n, 0);
  const hazard = PLANET_HAZARDS[currentPlanet.id];
  const risk = Math.round(hazardChance(currentPlanet.dangerLevel, equipment) * 100);

  let hint: HintKey | null = null;
  if (onFoot && stats.itemsMined === 0) hint = 'firstDeposit';
  else if (onFoot && craftedItems.length === 0 && RECIPES.some(canCraft)) hint = 'craft';
  else if (onFoot && stats.planetsVisited === 1) hint = 'takeOff';
  else if (inSpace && stats.planetsVisited <= 2 && !hud.navigation) hint = 'fly';

  const deposit = hud.deposit;
  const promptPlanet = hud.navigation ? planetName(hud.navigation.planetId) : '';

  return (
    <div className="hud">
      <div className="hud-place">
        <strong>{onFoot ? planetName(hud.planetId) : t(`world.phase.${phase}`, { planet: planetName(hud.planetId) })}</strong>
        {onFoot && hazard && (
          <span>
            {hazard.emoji} {t(`hazards.${hazard.id}.name`)} {risk}%
          </span>
        )}
        {inSpace && <span>{t('world.speed')} {Math.round(hud.speed)} m/s</span>}
        {hud.course && (
          <span className="hud-ship">
            {hud.course.angle === null ? <i>◎</i> : <i style={{ transform: `rotate(${hud.course.angle}rad)` }}>↑</i>}
            {t('map.course')}: {planetName(hud.course.planetId)} · {(hud.course.distance / 1000).toFixed(1)} km
          </span>
        )}
        {onFoot && hud.ship && (
          <span className="hud-ship">
            <i style={{ transform: `rotate(${hud.ship.angle}rad)` }}>↑</i>
            {t('world.ship')} {Math.round(hud.ship.distance)} m
          </span>
        )}
        {(onFoot || inSpace) && <GoalTracker planetId={onFoot ? hud.planetId : null} />}
      </div>

      <div className="hud-meters">
        <Meter label={t('world.cargo')} value={cargo / INVENTORY_SIZE} text={`${cargo}/${INVENTORY_SIZE}`} warn={cargo >= INVENTORY_SIZE} />
        {hud.fuel !== null && <Meter label={t('world.fuel')} value={hud.fuel} warn={hud.fuel < 0.2} />}
      </div>

      {(onFoot || inSpace) && (
        <div className={`crosshair ${deposit ? 'on-target' : ''}`}>
          {hud.dig !== null && (
            <svg viewBox="0 0 48 48">
              <circle cx="24" cy="24" r="21" pathLength="1" strokeDasharray={`${hud.dig} 1`} />
            </svg>
          )}
        </div>
      )}

      {deposit && (
        <div className="hud-deposit">
          <strong style={{ color: RARITY_COLORS[ITEMS[deposit.resourceId].rarity] }}>
            {ITEMS[deposit.resourceId].emoji} {t(`items.${deposit.resourceId}.name`)}
          </strong>
          <span className="hud-charges" aria-label={t('world.charges', { count: deposit.charges, max: deposit.maxCharges })}>
            {Array.from({ length: deposit.maxCharges }, (_, i) => (
              <i key={i} className={i < deposit.charges ? 'full' : ''} />
            ))}
          </span>
          {hud.dig === null && !touch && <span>{t('world.dig')}</span>}
        </div>
      )}

      <div className="hud-prompts">
        {hud.prompt && !deposit && (
          <button onClick={onInteract}>
            {!touch && <kbd>E</kbd>}
            {hud.prompt === 'board' ? t('world.board') : t('world.land', { planet: promptPlanet })}
          </button>
        )}
        {hud.canWarp && (
          <button onClick={onWarp}>
            {!touch && <kbd>F</kbd>}
            {t('world.warp', { planet: promptPlanet })}
          </button>
        )}
        {hint && !hud.prompt && !deposit && <p>{t(`world.hint.${hint}`)}</p>}
      </div>
    </div>
  );
}

function Meter({ label, value, text, warn }: { label: string; value: number; text?: string; warn: boolean }) {
  return (
    <div className={`hud-meter ${warn ? 'warn' : ''}`}>
      <span>{label} {text}</span>
      <div><i style={{ transform: `scaleX(${Math.min(1, value)})` }} /></div>
    </div>
  );
}

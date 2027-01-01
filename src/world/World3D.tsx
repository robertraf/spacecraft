/**
 * @fileoverview First-person mode. Connects the 3D engine to the game state
 * and lays the title screen, HUD, pause menu and panels over it.
 *
 * @module World3D
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INVENTORY_SIZE, RECIPES } from '../data/gameData';
import { planGoal } from '../data/recipeGoal';
import type { LogEntry } from '../context/GameContext';
import { useGame } from '../context/useGame';
import { useHaptics } from '../hooks/useHaptics';
import AuthUpgrade from '../components/AuthUpgrade';
import CraftingTable from '../components/CraftingTable';
import { LogMessage } from '../components/GameLog';
import Inventory from '../components/Inventory';
import { WorldEngine, type DigResult } from './engine/WorldEngine';
import { calculateRewards } from '../data/battleData';
import { BattleBriefing, BattleOverlay, type BattleState } from './BattleScreens';
import { keepBestScore } from './battleScore';
import Hud, { HudStore } from './Hud';
import TouchControls from './TouchControls';
import WorldMap from './WorldMap';
import './world.css';

type PanelId = 'inventory' | 'craft' | 'battle' | 'map';

const PANELS: { id: PanelId; key: string; code: string; emoji: string; labelKey: string }[] = [
  { id: 'map', key: 'M', code: 'KeyM', emoji: '🗺️', labelKey: 'tabs.map' },
  { id: 'inventory', key: 'I', code: 'KeyI', emoji: '🎒', labelKey: 'tabs.inventory' },
  { id: 'craft', key: 'C', code: 'KeyC', emoji: '🔧', labelKey: 'tabs.craft' },
  { id: 'battle', key: 'B', code: 'KeyB', emoji: '👾', labelKey: 'tabs.battle' },
];

const TOAST_MS = 4500;
const MAX_TOASTS = 4;

const CONTROLS = [
  ['move', ['W', 'A', 'S', 'D']],
  ['look', ['mouse']],
  ['dig', ['click']],
  ['jump', ['space']],
  ['boost', ['shift']],
  ['interact', ['E']],
  ['warp', ['F']],
  ['panels', ['M', 'I', 'C', 'B']],
] as const;
const NAMED_KEYS = new Set<string>(['mouse', 'click', 'space', 'shift']);

/** What a log entry means for a dig, or null when it is about something else. */
function digResult(entry: LogEntry): DigResult | null {
  switch (entry.key) {
    case 'log.mined':
      return { type: 'mined', resourceId: String(entry.params?.itemId) };
    case 'log.nothingFound':
      return { type: 'empty' };
    case 'log.inventoryFull':
      return { type: 'full' };
    case 'log.hazardHit':
    case 'log.hazardNoLoss':
      return { type: 'hazard', hazardId: String(entry.params?.hazardId) };
    default:
      return null;
  }
}

export default function World3D({ onLeave }: { onLeave: () => void }) {
  const game = useGame();
  const { currentPlanet, equipment, inventory, goalRecipeId, isMining, isTraveling, isLoaded, log } = game;
  const { t } = useTranslation();
  const haptics = useHaptics();

  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<WorldEngine | null>(null);
  const [hudStore] = useState(() => new HudStore());
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [started, setStarted] = useState(false);
  const [locked, setLocked] = useState(false);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [muted, setMuted] = useState(false);
  const [battle, setBattle] = useState<BattleState | null>(null);
  const [paused, setPaused] = useState(false);
  const [course, setCourse] = useState<string | null>(null);
  const [toasts, setToasts] = useState<{ id: number; entry: LogEntry }[]>([]);
  const toastId = useRef(0);

  const addToast = useCallback((entry: LogEntry) => {
    const id = ++toastId.current;
    setToasts(current => [...current, { id, entry }].slice(-MAX_TOASTS));
    setTimeout(() => setToasts(current => current.filter(toast => toast.id !== id)), TOAST_MS);
  }, []);

  const goalPlanets = useMemo(() => {
    const recipe = RECIPES.find(r => r.id === goalRecipeId);
    return new Set(recipe ? planGoal(recipe, inventory).resources.flatMap(r => r.planetIds) : []);
  }, [goalRecipeId, inventory]);

  // The engine outlives renders, so it reaches the latest game through a ref.
  const latest = useRef({ game, t, haptics, addToast, goalPlanets });
  useEffect(() => {
    latest.current = { game, t, haptics, addToast, goalPlanets };
  });

  useEffect(() => {
    const world = new WorldEngine({
      container: container.current!,
      planetId: latest.current.game.currentPlanet.id,
      touch,
      planetLabel: id => {
        const { t, goalPlanets } = latest.current;
        const name = t(`planets.${id}.name`);
        return goalPlanets.has(id) ? `${name} (${t('goal.marker')})` : name;
      },
      itemLabel: id => latest.current.t(`items.${id}.name`),
      shipLabel: () => latest.current.t('world.ship'),
      diverLabel: () => latest.current.t('battle3d.diver'),
      onHud: hudStore.set,
      onDig: resourceId => {
        latest.current.haptics.mine();
        latest.current.game.mine(resourceId);
      },
      onCargoFull: () => latest.current.addToast({ key: 'world.cargoFull', type: 'warning' }),
      onLand: planetId => {
        setCourse(current => (current === planetId ? null : current));
        latest.current.game.arrive(planetId);
      },
      onLockChange: setLocked,
      onBattleHit: who => {
        if (who === 'player') latest.current.haptics.explosion();
        else latest.current.haptics.mine();
      },
      onBattleResult: ({ outcome, ...result }) => {
        if (outcome === 'aborted') {
          setBattle(null);
          return;
        }
        keepBestScore(result.score);
        setBattle({ stage: outcome, ...result });
        world.input.freeMouse();
        if (outcome === 'cleared') latest.current.haptics.craft();
      },
    });
    engine.current = world;
    setMuted(world.audio.muted);
    if (import.meta.env.DEV) Object.assign(window, { __world: world });
    return () => {
      engine.current = null;
      world.dispose();
    };
  }, [hudStore, touch]);

  // A trip started in classic mode finishes on its own; wait for it to land.
  useEffect(() => {
    if (!isTraveling) engine.current?.syncPlanet(currentPlanet.id);
  }, [currentPlanet.id, isTraveling]);

  const cargo = Object.values(inventory).reduce((sum, n) => sum + n, 0);
  useEffect(() => {
    engine.current?.setLoadout({ equipment, isMining, isCargoFull: cargo >= INVENTORY_SIZE });
  }, [equipment, isMining, cargo]);

  const previousLog = useRef(log);
  useEffect(() => {
    if (previousLog.current === log) return;
    previousLog.current = log;
    const entry = log[0];
    if (!entry) return;
    addToast(entry);
    const result = digResult(entry);
    if (!result) return;
    engine.current?.reportDig(result);
    if (result.type === 'mined') haptics.mineSuccess();
    else haptics.mineFail();
  }, [log, addToast, haptics]);

  useEffect(() => {
    engine.current?.setCourse(course);
  }, [course]);

  const isReady = started && panel === null && (locked || touch);
  const showBattleOverlay = battle !== null && (battle.stage !== 'fighting' || paused || !isReady);
  const active = isReady && !showBattleOverlay;
  useEffect(() => {
    engine.current?.input.setActive(active);
  }, [active]);

  useEffect(() => {
    engine.current?.setCovered(panel !== null);
  }, [panel]);

  const openPanel = useCallback((id: PanelId) => {
    engine.current?.audio.play('ui-open', { volume: 0.6 });
    engine.current?.input.freeMouse();
    setPanel(id);
  }, []);

  const resume = useCallback(() => {
    setPanel(null);
    setPaused(false);
    engine.current?.input.capture(touch);
  }, [touch]);

  const closePanel = useCallback(() => {
    engine.current?.audio.play('ui-close', { volume: 0.6 });
    resume();
  }, [resume]);

  const isFighting = battle !== null;
  const pauseBattle = useCallback(() => {
    setPaused(true);
    engine.current?.input.freeMouse();
  }, []);

  useEffect(() => {
    if (!isFighting) return;
    const onHide = () => document.hidden && pauseBattle();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [isFighting, pauseBattle]);

  useEffect(() => {
    if (!started) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement) return;
      if (isFighting) {
        if (event.code === 'Escape') pauseBattle();
        return;
      }
      const wanted = PANELS.find(p => p.code === event.code);
      if (event.code === 'Escape' && panel) closePanel();
      else if (wanted && wanted.id === panel) closePanel();
      else if (wanted) openPanel(wanted.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [started, panel, isFighting, openPanel, closePanel, pauseBattle]);

  const start = () => {
    setStarted(true);
    engine.current?.start();
    engine.current?.input.capture(touch);
  };

  const changeCourse = (planetId: string | null) => {
    haptics.tap();
    engine.current?.audio.play('target', { volume: 0.5 });
    setCourse(planetId);
  };

  const warp = (planetId: string) => {
    haptics.travel();
    engine.current?.warpTo(planetId);
    resume();
  };

  const startBattle = () => {
    if (!engine.current?.startBattle()) return;
    setBattle({ stage: 'fighting', wave: 1, wavesCleared: 0, score: 0 });
    resume();
  };

  const continueBattle = () => {
    if (battle?.stage === 'cleared') {
      engine.current?.nextWave();
      setBattle({ ...battle, stage: 'fighting', wave: battle.wave + 1 });
    }
    resume();
  };

  const leaveBattle = () => {
    const rewards = calculateRewards(battle?.wavesCleared ?? 0, currentPlanet.resources);
    if (rewards.length > 0) game.addBattleRewards(rewards);
    engine.current?.endBattle();
    setBattle(null);
    resume();
  };

  const toggleMute = () => {
    engine.current?.audio.setMuted(!muted);
    setMuted(!muted);
  };

  const showMenu = !started || (!panel && !active && !battle);
  const openedPanel = PANELS.find(p => p.id === panel);

  return (
    <div className={`world ${goalRecipeId ? 'has-goal' : ''}`}>
      <div className="world-view" ref={container} />

      {started && (
        <>
          {!showMenu && !panel && !showBattleOverlay && (
            <Hud
              store={hudStore}
              touch={touch}
              onInteract={() => engine.current?.input.trigger('interact')}
              onWarp={() => engine.current?.input.trigger('warp')}
              onPause={pauseBattle}
            />
          )}
          {touch && active && <TouchControls store={hudStore} getInput={() => engine.current?.input ?? null} />}
          <div className="world-toasts" role="status">
            {toasts.map(({ id, entry }) => (
              <div key={id} className={`world-toast ${entry.type}`}>
                <LogMessage entry={entry} />
              </div>
            ))}
          </div>
          {!panel && !battle && (
            <nav className="world-nav">
              {PANELS.map(p => (
                <button key={p.id} onClick={() => openPanel(p.id)}>
                  <span aria-hidden>{p.emoji}</span>
                  {touch ? <span className="sr-only">{t(p.labelKey)}</span> : <>{t(p.labelKey)} <kbd>{p.key}</kbd></>}
                </button>
              ))}
            </nav>
          )}
        </>
      )}

      {showMenu && (
        <div className={`world-menu ${started ? 'paused' : ''}`}>
          <div className="world-menu-top">
            <AuthUpgrade />
            <button onClick={toggleMute}>{muted ? `🔇 ${t('world.unmute')}` : `🔊 ${t('world.mute')}`}</button>
            <button onClick={onLeave}>{t('world.classic')}</button>
          </div>
          <div className="world-menu-main">
            <h1>{started ? t('world.paused') : t('app.title')}</h1>
            {!started && <p>{t('world.tagline')}</p>}
            <button className="world-start" onClick={started ? resume : start} disabled={!isLoaded}>
              {!isLoaded ? t('world.loading') : started ? t('world.resume') : t('world.start')}
            </button>
          </div>
          {touch ? (
            <p className="world-touch-help">{t('world.controls.touch')}</p>
          ) : (
            <dl className="world-controls" aria-label={t('world.controls.title')}>
              {CONTROLS.map(([action, keys]) => (
                <div key={action}>
                  <dt>{keys.map(key => <kbd key={key}>{NAMED_KEYS.has(key) ? t(`world.controls.${key}`) : key}</kbd>)}</dt>
                  <dd>{t(`world.controls.${action}`)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      {battle && showBattleOverlay && (
        <BattleOverlay key={battle.stage} battle={battle} onContinue={continueBattle} onLeave={leaveBattle} />
      )}

      {openedPanel && (
        <div className="world-panel" onClick={event => event.target === event.currentTarget && closePanel()}>
          <section aria-label={t(openedPanel.labelKey)}>
            <header>
              <nav className="world-panel-tabs">
                {PANELS.map(p => (
                  <button key={p.id} onClick={() => panel !== p.id && openPanel(p.id)} aria-current={panel === p.id}>
                    {t(p.labelKey)}
                  </button>
                ))}
              </nav>
              <button className="world-panel-close" onClick={closePanel} aria-label={t('world.close')}>✕</button>
            </header>
            <div className="world-panel-body" key={panel}>
              {panel === 'inventory' && <Inventory />}
              {panel === 'craft' && <CraftingTable />}
              {panel === 'battle' && <BattleBriefing store={hudStore} onStart={startBattle} />}
              {panel === 'map' && <WorldMap store={hudStore} course={course} onCourse={changeCourse} onWarp={warp} />}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

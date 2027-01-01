/**
 * @fileoverview Global game context for SpaceCraft.
 *
 * Implements the React Context + useReducer pattern to manage all game state:
 * inventory, current planet, equipment, crafting, travel, and mining.
 * Automatically syncs state with the Convex backend after significant actions.
 *
 * @module GameContext
 */

import { useReducer, useCallback, useEffect, useRef, useState } from 'react';
import { useConvex, useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { GameContext } from './gameContextShared';
import { createSaveQueue } from './saveQueue';
import {
  beginHandoff,
  cancelHandoff,
  chooseProgress,
  forgetUnsaved,
  keepUnsaved,
  progressRank,
  type SavedProgress,
} from './progressStore';
import {
  PLANETS,
  ITEMS,
  INVENTORY_SIZE,
  TRAVEL_TIME_MS,
  MAX_LOG_ENTRIES,
  MINE_FAIL_CHANCE,
  isAvatarArtifact,
  mineCooldown,
  pickResource,
  type Planet,
  type Recipe,
} from '../data/gameData';
import type { BattleReward } from '../data/battleData';
import { loadGoal, saveGoal } from '../data/recipeGoal';
import { rollHazard, type HazardOutcome } from '../data/hazardData';

export interface LogEntry {
  key: string;
  params?: Record<string, string | number>;
  type: string;
}

interface Stats {
  itemsMined: number;
  itemsCrafted: number;
  planetsVisited: number;
}

interface GameState {
  currentPlanet: Planet;
  inventory: Record<string, number>;
  craftedItems: string[];
  discoveredPlanets: string[];
  equipment: string[];
  isTraveling: boolean;
  isMining: boolean;
  travelTarget: string | null;
  /** Recipe the player pinned as their goal. Kept on this device only. */
  goalRecipeId: string | null;
  /** What was thrown away and can still be brought back. Never saved. */
  discarded: Record<string, number>;
  log: LogEntry[];
  stats: Stats;
}

interface GameActions {
  /** Digs once. Without a resource, the planet's odds decide what comes out. */
  mine: (resourceId?: string) => void;
  travel: (planetId: string) => void;
  /** Lands on a planet right away, for when the player flew there. */
  arrive: (planetId: string) => void;
  craft: (recipe: Recipe) => void;
  setGoal: (recipeId: string | null) => void;
  equip: (itemId: string) => void;
  unequip: (itemId: string) => void;
  discard: (items: Record<string, number>) => void;
  /** Brings back everything discarded since it was last forgotten. */
  undoDiscard: () => void;
  forgetDiscarded: () => void;
  canCraft: (recipe: Recipe) => boolean;
  addBattleRewards: (rewards: BattleReward[]) => void;
  /** Leaves this game for the account the player is about to sign in to. */
  handOffProgress: () => void;
}

export type GameContextValue = GameState & GameActions & {
  /** False until the saved game (or its absence) is known. */
  isLoaded: boolean;
};

const initialState: GameState = {
  currentPlanet: PLANETS[0],
  inventory: {},
  craftedItems: [],
  discoveredPlanets: ['terra-nova'],
  equipment: [],
  isTraveling: false,
  isMining: false,
  travelTarget: null,
  goalRecipeId: null,
  discarded: {},
  log: [{ key: 'log.welcome', type: 'info' }],
  stats: { itemsMined: 0, itemsCrafted: 0, planetsVisited: 1 },
};

function getItemCount(inventory: Record<string, number>, itemId: string): number {
  return inventory[itemId] || 0;
}

function countItems(items: Record<string, number>): number {
  return Object.values(items).reduce((sum, n) => sum + n, 0);
}

function addToInventory(
  inventory: Record<string, number>,
  itemId: string,
  amount = 1,
): Record<string, number> | null {
  if (countItems(inventory) + amount > INVENTORY_SIZE) return null;
  return { ...inventory, [itemId]: (inventory[itemId] || 0) + amount };
}

function removeFromInventory(
  inventory: Record<string, number>,
  itemId: string,
  amount = 1,
): Record<string, number> | null {
  const current = inventory[itemId] || 0;
  if (current < amount) return null;
  const next = { ...inventory };
  next[itemId] = current - amount;
  if (next[itemId] === 0) delete next[itemId];
  return next;
}

function appendLog(log: LogEntry[], key: string, type: string, params?: Record<string, string | number>): LogEntry[] {
  return [{ key, params, type }, ...log].slice(0, MAX_LOG_ENTRIES);
}

// ---------------------------------------------------------------------------
// Action types
// ---------------------------------------------------------------------------

type GameAction =
  | {
      type: 'LOAD_SAVED';
      payload: SavedProgress;
    }
  | { type: 'MINE_START' }
  | { type: 'MINE_COMPLETE'; payload: { itemId: string; amount: number } }
  | { type: 'MINE_FAIL' }
  | { type: 'HAZARD'; payload: HazardOutcome }
  | { type: 'TRAVEL_START'; payload: string }
  | { type: 'TRAVEL_COMPLETE'; payload: string }
  | { type: 'CRAFT'; payload: Recipe }
  | { type: 'SET_GOAL'; payload: string | null }
  | { type: 'EQUIP'; payload: string }
  | { type: 'UNEQUIP'; payload: string }
  | { type: 'DISCARD'; payload: Record<string, number> }
  | { type: 'UNDO_DISCARD' }
  | { type: 'FORGET_DISCARDED' }
  | { type: 'ADD_LOG'; payload: { key: string; type: string; params?: Record<string, string | number> } }
  | { type: 'BATTLE_REWARDS'; payload: BattleReward[] };

function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'LOAD_SAVED': {
      const { currentPlanetId, discoveredPlanets, inventory, equipment, craftedItems, stats } = action.payload;
      const planet = PLANETS.find(p => p.id === currentPlanetId) ?? PLANETS[0];
      const safeInventory = Object.fromEntries(
        Object.entries(inventory || {}).filter(([itemId]) => ITEMS[itemId])
      );
      const safeEquipment = Array.isArray(equipment)
        ? equipment.filter(itemId => ITEMS[itemId])
        : [];
      const safeCraftedItems = Array.isArray(craftedItems)
        ? craftedItems.filter(itemId => ITEMS[itemId])
        : [];
      return {
        ...initialState,
        goalRecipeId: state.goalRecipeId,
        currentPlanet: planet,
        discoveredPlanets,
        inventory: safeInventory,
        equipment: safeEquipment,
        craftedItems: safeCraftedItems,
        stats,
        log: [{ key: 'log.welcomeBack', type: 'info' }],
      };
    }

    case 'MINE_START':
      return { ...state, isMining: true };

    case 'MINE_COMPLETE': {
      const { itemId, amount } = action.payload;
      const newInv = addToInventory(state.inventory, itemId, amount);
      if (!newInv) {
        return {
          ...state,
          isMining: false,
          log: appendLog(state.log, 'log.inventoryFull', 'warning'),
        };
      }
      const item = ITEMS[itemId];
      return {
        ...state,
        isMining: false,
        inventory: newInv,
        stats: { ...state.stats, itemsMined: state.stats.itemsMined + amount },
        log: appendLog(state.log, 'log.mined', 'success', { amount, emoji: item.emoji, itemId }),
      };
    }

    case 'MINE_FAIL':
      return {
        ...state,
        isMining: false,
        log: appendLog(state.log, 'log.nothingFound', 'warning'),
      };

    case 'HAZARD': {
      const { hazard, lost } = action.payload;
      // The roll used the inventory from when the dig started; the player may
      // have crafted since, so only destroy what is still in the hold.
      let inv = state.inventory;
      const destroyed: string[] = [];
      for (const [itemId, amount] of Object.entries(lost)) {
        const actual = Math.min(amount, getItemCount(inv, itemId));
        if (actual === 0) continue;
        inv = removeFromInventory(inv, itemId, actual) ?? inv;
        destroyed.push(`${actual}x ${ITEMS[itemId].emoji}`);
      }
      const lostSummary = destroyed.join(', ');
      const hazardParams = { emoji: hazard.emoji, hazardId: hazard.id };
      return {
        ...state,
        isMining: false,
        inventory: inv,
        log: lostSummary
          ? appendLog(state.log, 'log.hazardHit', 'error', { ...hazardParams, items: lostSummary })
          : appendLog(state.log, 'log.hazardNoLoss', 'error', hazardParams),
      };
    }

    case 'TRAVEL_START':
      return { ...state, isTraveling: true, travelTarget: action.payload };

    case 'TRAVEL_COMPLETE': {
      const planet = PLANETS.find(p => p.id === action.payload) ?? PLANETS[0];
      const discovered = state.discoveredPlanets.includes(planet.id)
        ? state.discoveredPlanets
        : [...state.discoveredPlanets, planet.id];
      return {
        ...state,
        isTraveling: false,
        travelTarget: null,
        currentPlanet: planet,
        discoveredPlanets: discovered,
        stats: { ...state.stats, planetsVisited: discovered.length },
        log: appendLog(state.log, 'log.arrived', 'info', { emoji: planet.emoji, planetId: planet.id }),
      };
    }

    case 'CRAFT': {
      const recipe = action.payload;
      let inv: Record<string, number> | null = { ...state.inventory };
      for (const [itemId, amount] of Object.entries(recipe.inputs)) {
        inv = removeFromInventory(inv, itemId, amount);
        if (!inv) {
          return {
            ...state,
            log: appendLog(state.log, 'log.notEnoughMaterials', 'error'),
          };
        }
      }
      inv = addToInventory(inv, recipe.output, recipe.amount);
      if (!inv) {
        return {
          ...state,
          log: appendLog(state.log, 'log.inventoryFullShort', 'warning'),
        };
      }
      const outputItem = ITEMS[recipe.output];
      return {
        ...state,
        inventory: inv,
        craftedItems: [...new Set([...state.craftedItems, recipe.output])],
        goalRecipeId: state.goalRecipeId === recipe.id ? null : state.goalRecipeId,
        stats: { ...state.stats, itemsCrafted: state.stats.itemsCrafted + 1 },
        log: appendLog(state.log, 'log.crafted', 'success', { amount: recipe.amount, emoji: outputItem.emoji, itemId: recipe.output }),
      };
    }

    case 'SET_GOAL':
      return { ...state, goalRecipeId: action.payload };

    case 'EQUIP': {
      const itemId = action.payload;
      if (state.equipment.includes(itemId)) return state;

      let inv = removeFromInventory(state.inventory, itemId, 1);
      if (!inv) return state;

      let nextEquipment = [...state.equipment];
      if (isAvatarArtifact(itemId)) {
        const slot = ITEMS[itemId]?.avatarSlot;
        if (slot) {
          const currentlyEquipped = nextEquipment.find((equippedId) => ITEMS[equippedId]?.avatarSlot === slot);
          if (currentlyEquipped) {
            nextEquipment = nextEquipment.filter((equippedId) => equippedId !== currentlyEquipped);
            const restoredInv = addToInventory(inv, currentlyEquipped, 1);
            if (!restoredInv) {
              return {
                ...state,
                log: appendLog(state.log, 'log.inventoryFullShort', 'warning'),
              };
            }
            inv = restoredInv;
          }
        }
      }

      return {
        ...state,
        inventory: inv,
        equipment: [...nextEquipment, itemId],
        log: appendLog(state.log, 'log.equipped', 'info', { emoji: ITEMS[itemId].emoji, itemId }),
      };
    }

    case 'UNEQUIP': {
      const itemId = action.payload;
      if (!state.equipment.includes(itemId)) return state;

      const inv = addToInventory(state.inventory, itemId, 1);
      if (!inv) {
        return {
          ...state,
          log: appendLog(state.log, 'log.inventoryFullShort', 'warning'),
        };
      }

      return {
        ...state,
        inventory: inv,
        equipment: state.equipment.filter((id) => id !== itemId),
        log: appendLog(state.log, 'log.unequipped', 'info', { emoji: ITEMS[itemId].emoji, itemId }),
      };
    }

    case 'DISCARD': {
      let inv = state.inventory;
      const removed: Record<string, number> = {};
      for (const [itemId, wanted] of Object.entries(action.payload)) {
        // A hazard may have destroyed some of it since the player chose.
        const amount = Math.min(wanted, getItemCount(inv, itemId));
        if (amount <= 0) continue;
        inv = removeFromInventory(inv, itemId, amount) ?? inv;
        removed[itemId] = amount;
      }
      const itemIds = Object.keys(removed);
      if (itemIds.length === 0) return state;

      const discarded = { ...state.discarded };
      for (const itemId of itemIds) discarded[itemId] = (discarded[itemId] ?? 0) + removed[itemId];
      return {
        ...state,
        inventory: inv,
        discarded,
        log: itemIds.length === 1
          ? appendLog(state.log, 'log.discarded', 'warning', { amount: removed[itemIds[0]], itemId: itemIds[0] })
          : appendLog(state.log, 'log.discardedMany', 'warning', { amount: countItems(removed) }),
      };
    }

    case 'UNDO_DISCARD': {
      const amount = countItems(state.discarded);
      if (amount === 0) return state;
      // What was mined in the meantime may have taken the room.
      if (countItems(state.inventory) + amount > INVENTORY_SIZE) {
        return { ...state, log: appendLog(state.log, 'log.noRoomToRestore', 'warning') };
      }
      const inv = { ...state.inventory };
      for (const [itemId, count] of Object.entries(state.discarded)) inv[itemId] = getItemCount(inv, itemId) + count;
      return {
        ...state,
        inventory: inv,
        discarded: {},
        log: appendLog(state.log, 'log.restored', 'info', { amount }),
      };
    }

    case 'FORGET_DISCARDED':
      return countItems(state.discarded) === 0 ? state : { ...state, discarded: {} };

    case 'ADD_LOG':
      return {
        ...state,
        log: appendLog(state.log, action.payload.key, action.payload.type, action.payload.params),
      };

    case 'BATTLE_REWARDS': {
      let inv: Record<string, number> = { ...state.inventory };
      const added: string[] = [];
      const lost: string[] = [];
      let gained = 0;
      for (const reward of action.payload) {
        const result = addToInventory(inv, reward.itemId, reward.amount);
        const label = `${reward.amount}x ${ITEMS[reward.itemId]?.emoji ?? ''}`;
        if (result) {
          inv = result;
          gained += reward.amount;
          added.push(label);
        } else {
          lost.push(label);
        }
      }
      let log = state.log;
      if (added.length > 0) log = appendLog(log, 'log.battleRewards', 'success', { items: added.join(', ') });
      if (lost.length > 0) log = appendLog(log, 'log.battleRewardsLost', 'warning', { items: lost.join(', ') });
      return {
        ...state,
        inventory: inv,
        stats: { ...state.stats, itemsMined: state.stats.itemsMined + gained },
        log,
      };
    }

    default:
      return state;
  }
}

function toProgress(state: GameState): SavedProgress {
  return {
    currentPlanetId: state.currentPlanet.id,
    discoveredPlanets: state.discoveredPlanets,
    inventory: state.inventory,
    equipment: state.equipment,
    craftedItems: state.craftedItems,
    stats: state.stats,
  };
}

interface MineFlags {
  hasDrill: boolean;
  hasElectricPickaxe: boolean;
  hasPickaxe: boolean;
}

function calculateMineAmount({ hasDrill, hasElectricPickaxe, hasPickaxe }: MineFlags): number {
  if (hasDrill) return Math.random() < 0.5 ? 3 : 2;
  if (hasElectricPickaxe) return Math.random() < 0.5 ? 3 : 2;
  if (hasPickaxe) return Math.random() < 0.5 ? 2 : 1;
  return 1;
}

// Internal utilities intentionally namespaced for unit tests only.
export const __testUtils = {
  initialState,
  gameReducer,
  calculateMineAmount,
} as const;

/**
 * Global game context provider for one signed-in user.
 */
export function GameProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [state, dispatch] = useReducer(gameReducer, initialState, state => ({ ...state, goalRecipeId: loadGoal() }));
  const [isLoaded, setIsLoaded] = useState(false);
  // Only the first answer is used. Staying subscribed would send the whole
  // player back after every save.
  const savedPlayer = useQuery(api.players.getMyPlayer, isLoaded ? 'skip' : {});
  const saveState = useMutation(api.players.saveGameState);
  const convex = useConvex();
  const hasLoaded = useRef(false);
  const skipNextSync = useRef(false);
  const [saves] = useState(() => createSaveQueue<SavedProgress>({
    send: saveState,
    isConnected: () => convex.connectionState().isWebSocketConnected,
    fetchSaved: () => convex.query(api.players.getMyPlayer, {}),
    rank: progressRank,
    onSaved: progress => forgetUnsaved(userId, progress),
    onOvertaken: progress => {
      forgetUnsaved(userId, progress);
      skipNextSync.current = true;
      dispatch({ type: 'LOAD_SAVED', payload: progress });
    },
  }));

  const mineTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const travelTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestState = useRef(state);
  useEffect(() => {
    latestState.current = state;
  }, [state]);

  useEffect(() => {
    return () => {
      if (mineTimeoutRef.current) clearTimeout(mineTimeoutRef.current);
      if (travelTimeoutRef.current) clearTimeout(travelTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (savedPlayer === undefined) return;
    if (hasLoaded.current) return;
    hasLoaded.current = true;
    setIsLoaded(true);
    const { progress, isSaved } = chooseProgress(userId, savedPlayer);
    if (progress) {
      saves.start(progress);
      if (isSaved) forgetUnsaved(userId, progress);
      else keepUnsaved(userId, progress);
      // Loading changes the state too, and that change may be saved already.
      skipNextSync.current = isSaved;
      dispatch({ type: 'LOAD_SAVED', payload: progress });
    }
    cancelHandoff();
  }, [savedPlayer, saves, userId]);

  useEffect(() => {
    const unsubscribe = convex.subscribeToConnectionState(() => saves.flush());
    const refresh = () => {
      if (document.visibilityState === 'visible') saves.refresh();
    };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [convex, saves]);

  useEffect(() => {
    if (!hasLoaded.current) return;
    if (state.isMining || state.isTraveling) return;

    if (skipNextSync.current) {
      skipNextSync.current = false;
      return;
    }

    const progress = toProgress(latestState.current);
    keepUnsaved(userId, progress);
    saves.save(progress);
  }, [
    state.inventory,
    state.equipment,
    state.craftedItems,
    state.discoveredPlanets,
    state.currentPlanet,
    state.stats,
    state.isMining,
    state.isTraveling,
    saves,
    userId,
  ]);

  useEffect(() => saveGoal(state.goalRecipeId), [state.goalRecipeId]);

  const mine = useCallback((resourceId?: string) => {
    if (state.isMining || state.isTraveling) return;
    dispatch({ type: 'MINE_START' });

    const planet = state.currentPlanet;
    const hasPickaxe = state.equipment.includes('space-pickaxe');
    const hasElectricPickaxe = state.equipment.includes('electric-pickaxe');
    const hasDrill = state.equipment.includes('quantum-drill');
    const hasScanner = state.equipment.includes('scanner');

    mineTimeoutRef.current = setTimeout(() => {
      const hazard = rollHazard(planet.id, planet.dangerLevel, state.equipment, state.inventory);
      if (hazard) {
        dispatch({ type: 'HAZARD', payload: hazard });
        return;
      }

      const roll = Math.random();
      if (roll < MINE_FAIL_CHANCE && !hasScanner) {
        dispatch({ type: 'MINE_FAIL' });
        return;
      }

      const chosen = resourceId ?? pickResource(planet.resources, { hasScanner, roll: Math.random() });
      const amount = calculateMineAmount({ hasDrill, hasElectricPickaxe, hasPickaxe });
      dispatch({ type: 'MINE_COMPLETE', payload: { itemId: chosen, amount } });
    }, mineCooldown(state.equipment));
  }, [state.isMining, state.isTraveling, state.currentPlanet, state.equipment, state.inventory]);

  const travel = useCallback((planetId: string) => {
    if (state.isTraveling || state.isMining) return;
    if (state.currentPlanet.id === planetId) return;
    dispatch({ type: 'TRAVEL_START', payload: planetId });

    const hasJetpack = state.equipment.includes('jetpack');
    const hasWarp = state.equipment.includes('warp-drive');
    const time = hasWarp ? 500 : hasJetpack ? 1500 : TRAVEL_TIME_MS;

    travelTimeoutRef.current = setTimeout(() => {
      dispatch({ type: 'TRAVEL_COMPLETE', payload: planetId });
    }, time);
  }, [state.isTraveling, state.isMining, state.currentPlanet, state.equipment]);

  const arrive = useCallback((planetId: string) => {
    if (state.currentPlanet.id === planetId) return;
    dispatch({ type: 'TRAVEL_COMPLETE', payload: planetId });
  }, [state.currentPlanet]);

  const craft = useCallback((recipe: Recipe) => {
    dispatch({ type: 'CRAFT', payload: recipe });
  }, []);

  const setGoal = useCallback((recipeId: string | null) => {
    dispatch({ type: 'SET_GOAL', payload: recipeId });
  }, []);

  const equip = useCallback((itemId: string) => {
    dispatch({ type: 'EQUIP', payload: itemId });
  }, []);

  const unequip = useCallback((itemId: string) => {
    dispatch({ type: 'UNEQUIP', payload: itemId });
  }, []);

  const discard = useCallback((items: Record<string, number>) => {
    dispatch({ type: 'DISCARD', payload: items });
  }, []);

  const undoDiscard = useCallback(() => dispatch({ type: 'UNDO_DISCARD' }), []);

  const forgetDiscarded = useCallback(() => dispatch({ type: 'FORGET_DISCARDED' }), []);

  const canCraft = useCallback((recipe: Recipe): boolean => {
    for (const [itemId, amount] of Object.entries(recipe.inputs)) {
      if (getItemCount(state.inventory, itemId) < amount) return false;
    }
    return true;
  }, [state.inventory]);

  const addBattleRewards = useCallback((rewards: BattleReward[]) => {
    dispatch({ type: 'BATTLE_REWARDS', payload: rewards });
  }, []);

  const handOffProgress = useCallback(() => {
    if (hasLoaded.current) beginHandoff(userId, toProgress(latestState.current));
  }, [userId]);

  return (
    <GameContext.Provider value={{
      ...state,
      isLoaded,
      mine, travel, arrive, craft, setGoal, equip, unequip, discard, undoDiscard, forgetDiscarded, canCraft, addBattleRewards, handOffProgress,
    }}>
      {children}
    </GameContext.Provider>
  );
}


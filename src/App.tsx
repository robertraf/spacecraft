/**
 * @fileoverview Root component of the SpaceCraft application.
 *
 * Handles automatic anonymous authentication with Convex Auth,
 * the choice between the first-person world and the classic tabbed view,
 * and the classic layout.
 *
 * @module App
 */

import { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useConvexAuth } from 'convex/react';
import { useAuthActions } from '@convex-dev/auth/react';
import { GameProvider } from './context/GameContext';
import { useGame } from './context/useGame';
import PlanetView from './components/PlanetView';
import StarMap from './components/StarMap';
import Inventory from './components/Inventory';
import CraftingTable from './components/CraftingTable';
import SpaceInvaders from './components/SpaceInvaders';
import GameLog from './components/GameLog';
import AuthUpgrade from './components/AuthUpgrade';
import { useHaptics } from './hooks/useHaptics';
import { loadViewMode, saveViewMode, supportsWorld, type ViewMode } from './world/viewMode';
import './App.css';

const World3D = lazy(() => import('./world/World3D'));

interface Tab {
  id: string;
  labelKey: string;
  emoji: string;
  component: React.ComponentType;
}

const TABS: Tab[] = [
  { id: 'planet', labelKey: 'tabs.planet', emoji: '🌍', component: PlanetView },
  { id: 'map', labelKey: 'tabs.map', emoji: '🗺️', component: StarMap },
  { id: 'battle', labelKey: 'tabs.battle', emoji: '👾', component: SpaceInvaders },
  { id: 'inventory', labelKey: 'tabs.inventory', emoji: '🎒', component: Inventory },
  { id: 'craft', labelKey: 'tabs.craft', emoji: '🔧', component: CraftingTable },
];

function ClassicUI({ onEnterWorld }: { onEnterWorld: (() => void) | null }) {
  const { t } = useTranslation();
  const { stats } = useGame();
  const [activeTab, setActiveTab] = useState('planet');
  const ActiveComponent = TABS.find(t => t.id === activeTab)!.component;
  const haptics = useHaptics();

  return (
    <div className="game-container">
      <header className="game-header">
        <div className="header-row">
          <div>
            <h1>🚀 {t('app.title')}</h1>
            <p className="subtitle">{t('app.subtitle')}</p>
          </div>
          <AuthUpgrade />
        </div>
        {onEnterWorld && (
          <button className="enter-world-btn" onClick={onEnterWorld}>
            {t('world.enter3d')}
          </button>
        )}
        <div className="stats-bar">
          <div className="stat-item">
            <span className="stat-value">⛏️ {stats.itemsMined}</span>
            <span className="stat-label">{t('stats.mined')}</span>
          </div>
          <div className="stat-item">
            <span className="stat-value">🔧 {stats.itemsCrafted}</span>
            <span className="stat-label">{t('stats.crafted')}</span>
          </div>
          <div className="stat-item">
            <span className="stat-value">🌍 {stats.planetsVisited}</span>
            <span className="stat-label">{t('stats.planets')}</span>
          </div>
        </div>
      </header>

      <main className="game-main">
        <ActiveComponent />
      </main>

      <GameLog />

      <nav className="game-nav">
        {TABS.map(tab => (
          <button
            key={tab.id}
            className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => { if (tab.id !== activeTab) { haptics.tap(); setActiveTab(tab.id); } }}
          >
            <span aria-hidden>{tab.emoji}</span>
            <span>{t(tab.labelKey)}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function GameUI() {
  const [canUseWorld] = useState(supportsWorld);
  const [mode, setMode] = useState<ViewMode>(loadViewMode);

  const changeMode = (next: ViewMode) => {
    saveViewMode(next);
    setMode(next);
  };

  if (!canUseWorld || mode === 'classic') {
    return <ClassicUI onEnterWorld={canUseWorld ? () => changeMode('world') : null} />;
  }
  return (
    <Suspense fallback={<LoadingScreen />}>
      <World3D onLeave={() => changeMode('classic')} />
    </Suspense>
  );
}

function LoadingScreen() {
  const { t } = useTranslation();
  return (
    <div className="loading-screen">
      <div className="loading-planet">🚀</div>
      <p>{t('app.loading')}</p>
    </div>
  );
}

export default function App() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { signIn } = useAuthActions();

  const didInitAuth = useRef(false);
  useEffect(() => {
    if (isLoading || didInitAuth.current) return;
    didInitAuth.current = true;
    if (!isAuthenticated) {
      void signIn('anonymous').catch(error => {
        console.error('Anonymous sign-in failed', error);
      });
    }
  }, [isLoading, isAuthenticated, signIn]);

  if (isLoading || !isAuthenticated) {
    return <LoadingScreen />;
  }

  return (
    <GameProvider>
      <GameUI />
    </GameProvider>
  );
}

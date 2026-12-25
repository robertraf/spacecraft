/**
 * @fileoverview Star map of the first-person world. It shows where the planets
 * and the ship really are, and sets the course the cockpit guides to.
 *
 * @module WorldMap
 */

import { useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { ITEMS, PLANETS, RECIPES } from '../data/gameData';
import { PLANET_HAZARDS, hazardChance } from '../data/hazardData';
import { planGoal } from '../data/recipeGoal';
import { useGame } from '../context/useGame';
import { BIOMES } from './biomes';
import { MAP_HEIGHT, MAP_WIDTH, mapHeading, mapOrbit, mapPoint } from './course';
import type { HudStore } from './Hud';

interface WorldMapProps {
  store: HudStore;
  course: string | null;
  onCourse: (planetId: string | null) => void;
  onWarp: (planetId: string) => void;
}

const ORBITS = PLANETS.map(planet => {
  const [x, , z] = BIOMES[planet.id].orbit.position;
  return { id: planet.id, ...mapOrbit(Math.hypot(x, z)) };
});
const BELT = mapOrbit(2050);
const SUN = mapPoint(0, 0, 0);

const percent = ({ left, top }: { left: number; top: number }) => ({ left: `${left * 100}%`, top: `${top * 100}%` });

export default function WorldMap({ store, course, onCourse, onWarp }: WorldMapProps) {
  const { t } = useTranslation();
  const { currentPlanet, discoveredPlanets, equipment, goalRecipeId, inventory } = useGame();
  const ship = useSyncExternalStore(store.subscribe, () => store.get()?.flight ?? null);
  const nearby = useSyncExternalStore(store.subscribe, () => {
    const hud = store.get();
    return hud?.prompt === 'land' ? hud.navigation?.planetId : undefined;
  });

  const missing = useMemo(() => {
    const recipe = RECIPES.find(r => r.id === goalRecipeId);
    return new Map(recipe ? planGoal(recipe, inventory).resources.map(r => [r.itemId, r.amount]) : []);
  }, [goalRecipeId, inventory]);
  const isUseful = (resources: string[]) => resources.some(id => missing.has(id));

  const hereId = ship ? null : currentPlanet.id;
  const [selectedId, setSelectedId] = useState(
    () => course ?? PLANETS.find(p => p.id !== hereId && isUseful(p.resources))?.id ?? currentPlanet.id,
  );
  const selected = PLANETS.find(p => p.id === selectedId)!;
  const isHere = selected.id === hereId;
  const isCourse = selected.id === course;
  const hazard = PLANET_HAZARDS[selected.id];
  const risk = Math.round(hazardChance(selected.dangerLevel, equipment) * 100);
  const canWarp = ship !== null && equipment.includes('warp-drive') && nearby !== selected.id;

  return (
    <div className="chart">
      <div className="chart-sky" style={{ aspectRatio: `${MAP_WIDTH} / ${MAP_HEIGHT}` }}>
        <svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} aria-hidden>
          <ellipse className="chart-belt" {...BELT} />
          {ORBITS.map(({ id, ...orbit }) => (
            <ellipse key={id} className="chart-orbit" {...orbit} />
          ))}
        </svg>
        <i className="chart-sun" style={percent(SUN)} />
        {PLANETS.map(planet => (
          <button
            key={planet.id}
            className={`chart-planet ${planet.id === course ? 'course' : ''}`}
            style={percent(mapPoint(...BIOMES[planet.id].orbit.position))}
            aria-pressed={planet.id === selected.id}
            onClick={() => setSelectedId(planet.id)}
          >
            <i
              style={{
                backgroundColor: planet.color,
                backgroundImage: `url(${import.meta.env.BASE_URL}assets/textures/planet-${planet.id}.webp)`,
              }}
            />
            <span>
              {t(`planets.${planet.id}.name`)}
              {planet.id === hereId && <small>{t('map.here')}</small>}
              {planet.id !== hereId && isUseful(planet.resources) && <small>{t('goal.marker')}</small>}
            </span>
          </button>
        ))}
        {ship && (
          <svg
            className="chart-ship"
            viewBox="0 0 24 24"
            role="img"
            aria-label={t('world.ship')}
            style={{
              ...percent(mapPoint(ship.x, ship.y, ship.z)),
              rotate: `${mapHeading(ship.forwardX, ship.forwardZ)}rad`,
            }}
          >
            <path d="M12 2 20 21 12 16 4 21z" />
          </svg>
        )}
      </div>

      <section className="chart-details" aria-live="polite">
        <h4>
          {t(`planets.${selected.id}.name`)}
          {!discoveredPlanets.includes(selected.id) && <small>{t('map.unvisited')}</small>}
        </h4>
        <p>{t(`planets.${selected.id}.description`)}</p>
        {hazard && (
          <p>{t('planet.hazardRisk', { emoji: hazard.emoji, name: t(`hazards.${hazard.id}.name`), chance: risk })}</p>
        )}
        <ul>
          {selected.resources.map(id => (
            <li key={id} className={missing.has(id) ? 'needed' : ''}>
              {ITEMS[id].emoji} {t(`items.${id}.name`)}
              {missing.has(id) && ` · ${t('map.missing', { count: missing.get(id) })}`}
            </li>
          ))}
        </ul>
        {isHere ? (
          <p>{t('map.youAreHere')}</p>
        ) : (
          <div className="chart-actions">
            <button className={isCourse ? '' : 'primary'} onClick={() => onCourse(isCourse ? null : selected.id)}>
              {isCourse ? t('map.clearCourse') : t('map.setCourse')}
            </button>
            {canWarp && <button onClick={() => onWarp(selected.id)}>{t('world.phase.warp')}</button>}
          </div>
        )}
        {isCourse && <p>{t(ship ? 'map.courseInSpace' : 'map.courseOnFoot')}</p>}
      </section>
    </div>
  );
}

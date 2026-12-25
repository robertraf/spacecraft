/**
 * @fileoverview EXPERIMENT: switches the terrain between Blood and TypeScript
 * and times both on this device. Not translated, since it never ships.
 *
 * @module TerrainLab
 */

import { useEffect, useState } from 'react';
import { BIOMES } from './biomes';
import { fillBlock, loadBloodTerrain, setTerrainEngine, terrainEngine, type TerrainEngine } from './bloodTerrain';

const SIZE = 227;
const ROUNDS = 5;
/** Browsers round their clock to about 1 ms, so each reading covers several grids. */
const GRIDS_PER_ROUND = 6;

function compare(planetId: string): string {
  const biome = BIOMES[planetId];
  const grids = { blood: new Float32Array(SIZE * SIZE), typescript: new Float32Array(SIZE * SIZE) };
  const total = { blood: 0, typescript: 0 };
  const engines: TerrainEngine[] = ['typescript', 'blood'];
  // Round 0 only warms both engines up.
  for (let round = 0; round <= ROUNDS; round++) {
    for (const engine of engines) {
      const start = performance.now();
      for (let i = 0; i < GRIDS_PER_ROUND; i++) {
        fillBlock(engine, biome, grids[engine], SIZE, 0, 0, SIZE, SIZE, -280 + i * 50, round * 50);
      }
      if (round > 0) total[engine] += performance.now() - start;
    }
  }
  const difference = grids.blood.reduce((worst, h, i) => Math.max(worst, Math.abs(h - grids.typescript[i])), 0);
  const each = (engine: TerrainEngine) => (total[engine] / (ROUNDS * GRIDS_PER_ROUND)).toFixed(1);
  return `TypeScript ${each('typescript')} ms · Blood ${each('blood')} ms · diferencia máxima ${(difference * 1000).toFixed(3)} mm`;
}

export default function TerrainLab({ planetId }: { planetId: string }) {
  const [engine, setEngine] = useState<TerrainEngine | 'loading'>('loading');
  const [result, setResult] = useState('');

  useEffect(() => {
    let mounted = true;
    void loadBloodTerrain().then(() => mounted && setEngine(terrainEngine()));
    return () => { mounted = false; };
  }, []);

  const toggle = () => {
    setTerrainEngine(engine === 'blood' ? 'typescript' : 'blood');
    setEngine(terrainEngine());
  };
  const run = () => {
    setResult('Midiendo…');
    // Two frames, so the message is on screen before the work blocks the page.
    requestAnimationFrame(() => requestAnimationFrame(() => setResult(compare(planetId))));
  };

  return (
    <div className="terrain-lab">
      <button onClick={toggle} disabled={engine === 'loading'}>
        Terreno: {engine === 'loading' ? 'cargando…' : engine === 'blood' ? 'Blood' : 'TypeScript'}
      </button>
      <button onClick={run} disabled={engine === 'loading'}>Comparar velocidad</button>
      <p role="status">{result}</p>
    </div>
  );
}

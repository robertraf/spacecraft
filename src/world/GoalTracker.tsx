/**
 * @fileoverview The pinned recipe in the HUD: what is missing and where it is.
 *
 * @module GoalTracker
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ITEMS, RECIPES } from '../data/gameData';
import { planGoal } from '../data/recipeGoal';
import { useGame } from '../context/useGame';

/** Longer lists would cover the view, above all on phones. */
const MAX_ROWS = 3;

/** @param props.planetId Planet the player stands on, or null in space. */
export default function GoalTracker({ planetId }: { planetId: string | null }) {
  const { t } = useTranslation();
  const { goalRecipeId, inventory } = useGame();
  const recipe = RECIPES.find(r => r.id === goalRecipeId);
  const plan = useMemo(() => recipe && planGoal(recipe, inventory), [recipe, inventory]);
  if (!recipe || !plan) return null;

  const isHere = (planetIds: string[]) => planetId !== null && planetIds.includes(planetId);
  // What can be mined right here goes first.
  const resources = [...plan.resources].sort((a, b) => Number(isHere(b.planetIds)) - Number(isHere(a.planetIds)));
  const hidden = resources.length - MAX_ROWS;
  const itemName = (id: string) => `${ITEMS[id].emoji} ${t(`items.${id}.name`)}`;

  return (
    <div className="hud-goal">
      <strong>{itemName(recipe.output)}</strong>
      {resources.slice(0, MAX_ROWS).map(({ itemId, amount, planetIds }) => (
        <span key={itemId} className={isHere(planetIds) ? 'here' : ''}>
          {itemName(itemId)}{'\u00a0'}×{amount}
          <small>{isHere(planetIds) ? t('goal.here') : planetIds.map(id => t(`planets.${id}.name`)).join(', ')}</small>
        </span>
      ))}
      {hidden > 0 && <span>{t('goal.more', { count: hidden })}</span>}
      {resources.length === 0 && (
        <span className="here">
          {plan.crafts.length > 0
            ? t('goal.craftFirst', { items: plan.crafts.map(c => `${t(`items.${c.itemId}.name`)} ×${c.amount}`).join(', ') })
            : t('goal.ready')}
        </span>
      )}
    </div>
  );
}

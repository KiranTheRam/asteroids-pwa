// Roguelite upgrades panel: spend minerals on permanent bonuses.
import { UPGRADES } from './config.js';
import { getRoguelite, setRoguelite } from './storage.js';
import { makeDialog } from './dialog.js';

const $ = (id) => document.getElementById(id);
let dialog = null;

function render(focusKey = null) {
  const rl = getRoguelite();
  const upg = rl.upgrades || {};

  $('upg-minerals').textContent = rl.minerals;

  const list = $('upgrade-list');
  list.innerHTML = '';

  for (const def of UPGRADES) {
    const level = upg[def.key] || 0;
    const maxLevel = def.costs.length;
    const nextCost = level < maxLevel ? def.costs[level] : null;
    const maxed = level >= maxLevel;
    const canAfford = !maxed && rl.minerals >= nextCost;

    const row = document.createElement('div');
    row.className = 'upg-row';

    const info = document.createElement('div');
    info.className = 'upg-info';
    const name = document.createElement('span');
    name.className = 'upg-name';
    name.textContent = def.label;
    const hint = document.createElement('span');
    hint.className = 'upg-hint';
    hint.textContent = def.hint;
    info.appendChild(name);
    info.appendChild(hint);

    const right = document.createElement('div');
    right.className = 'upg-right';

    const lvlEl = document.createElement('span');
    lvlEl.className = 'upg-level';
    lvlEl.textContent = maxed ? 'MAX' : `${level}/${maxLevel}`;

    const btn = document.createElement('button');
    btn.className = 'upg-buy' + (canAfford ? ' can-afford' : '');
    btn.disabled = !canAfford;
    btn.textContent = maxed ? '—' : `${nextCost} ⬡`;
    btn.addEventListener('click', () => {
      const current = getRoguelite();
      const cost = def.costs[current.upgrades[def.key] || 0];
      // Stale if bought to the max in another tab: cost is then undefined.
      if (!(current.minerals >= cost)) { render(); return; }
      current.minerals -= cost;
      current.upgrades[def.key] = (current.upgrades[def.key] || 0) + 1;
      setRoguelite(current);
      render(def.key); // rebuilds the list, so put focus back afterwards
    });

    right.appendChild(lvlEl);
    right.appendChild(btn);
    row.appendChild(info);
    row.appendChild(right);
    list.appendChild(row);
    if (def.key === focusKey) (btn.disabled ? $('upg-close') : btn).focus({ preventScroll: true });
  }
}

export function initUpgradesUI() {
  dialog = makeDialog('upgrades', {
    onOpen() {
      render();
      $('upgrades').querySelector('.panel').scrollTop = 0;
    },
  });
  $('upg-close').addEventListener('click', dialog.close);
  $('upg-close-top').addEventListener('click', dialog.close);
  $('upg-open').addEventListener('click', dialog.open);
}

export function openUpgrades() { dialog.open(); }

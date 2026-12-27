// Binds the DOM settings panel to the live `settings` singleton + audio mute.
import { settings, saveSettings, resetSettings } from './settings.js';
import { getMuted, toggleMute, unlock } from './audio.js';
import { makeDialog } from './dialog.js';
import { planetGL } from './planet-gl.js';

const $ = (id) => document.getElementById(id);
const fmtX = (v) => Number(v).toFixed(2).replace(/0$/, '') + '×';

// [settingKey, sliderId, outputId, formatter]
const SLIDERS = [
  ['thruster', 'set-thruster', 'out-thruster', fmtX],
  ['turn', 'set-turn', 'out-turn', fmtX],
  ['fov', 'set-fov', 'out-fov', fmtX],
  ['shake', 'set-shake', 'out-shake', (v) => (Number(v) === 0 ? 'Off' : Math.round(v * 100) + '%')],
];
// [settingKey, checkboxId]  (sound is special-cased via audio mute)
const TOGGLES = [
  ['indicator', 'set-indicator'],
  ['swapSides', 'set-swapsides'],
  ['twinStick', 'set-twinstick'],
  ['glow', 'set-glow'],
  ['haptics', 'set-haptics'],
  ['showFps', 'set-showfps'],
  // per-effect sound switches
  ['sndFire', 'set-snd-fire'],
  ['sndExplode', 'set-snd-explode'],
  ['sndThrust', 'set-snd-thrust'],
  ['sndUfo', 'set-snd-ufo'],
  ['sndPowerup', 'set-snd-powerup'],
  ['sndDeath', 'set-snd-death'],
  // arcade content, shared by Arcade and Planet
  ['arcHunter', 'set-arc-hunter'],
  ['arcMine', 'set-arc-mine'],
  ['arcSniper', 'set-arc-sniper'],
  ['arcPierce', 'set-arc-pierce'],
  ['arcHoming', 'set-arc-homing'],
  ['arcSlow', 'set-arc-slow'],
  ['arcBomb', 'set-arc-bomb'],
  ['arcCombo', 'set-arc-combo'],
  ['arcExplosive', 'set-arc-explosive'],
  ['arcGravity', 'set-arc-gravity'],
  ['arcAstCrystal',  'set-arc-ast-crystal'],
  ['arcAstIron',     'set-arc-ast-iron'],
  ['arcAstIce',      'set-arc-ast-ice'],
  ['arcAstParasite', 'set-arc-ast-parasite'],
];

const MODES = {
  classic: 'The original: rocks, UFOs and three power-ups.',
  arcade: 'Classic plus the extras below. Turn off any you don\u2019t want.',
  planet: 'A twin-stick shooter on a small world. Match your weapon to each rock, boost through trouble, and beat the core to reach the next planet.',
};
const getMode = () => (settings.planet ? 'planet' : settings.arcade ? 'arcade' : 'classic');

const TABS = ['game', 'controls', 'display', 'sound'];
let onSoundChange = null;
let isRunActive = () => false;
let dialog = null;
let resetTimer = 0;

function selectTab(name) {
  for (const t of TABS) {
    const on = t === name;
    $('tab-' + t).setAttribute('aria-selected', on);
    $('tab-' + t).tabIndex = on ? 0 : -1;
    $('page-' + t).hidden = !on;
  }
  $('settings').querySelector('.pages').scrollTop = 0;
}

function syncMode() {
  const mode = getMode();
  for (const r of document.getElementsByName('mode')) r.checked = r.value === mode;
  $('mode-desc').textContent = mode === 'planet' && !planetGL()
    ? 'Planet mode needs WebGL 2, which isn\u2019t available here. You\u2019ll get Classic instead.' : MODES[mode];
  $('arc-content').dataset.mode = mode;
  $('arc-content').hidden = mode === 'classic';
}

// Individual effects do nothing while the master switch is off.
function syncSound() {
  const off = getMuted();
  $('set-sound').checked = !off;
  for (const cb of document.querySelectorAll('#page-sound .tile input')) cb.disabled = off;
}

function syncToUI() {
  for (const [key, sid, oid, fmt] of SLIDERS) {
    $(sid).value = settings[key];
    $(oid).textContent = fmt(settings[key]);
  }
  for (const [key, cid] of TOGGLES) $(cid).checked = settings[key];
  syncMode();
  syncSound();
  $('run-note').classList.toggle('hidden', !isRunActive());
}

// RESET ALL sits next to DONE and can't be undone, so it takes a second tap.
function disarmReset() {
  clearTimeout(resetTimer);
  resetTimer = 0;
  $('set-reset').textContent = 'RESET ALL';
  $('set-reset').classList.remove('confirm');
}

function onReset() {
  if (!resetTimer) {
    $('set-reset').textContent = 'TAP AGAIN';
    $('set-reset').classList.add('confirm');
    resetTimer = setTimeout(disarmReset, 3000);
    return;
  }
  disarmReset();
  resetSettings();
  // Master sound is persisted separately from the per-effect settings.
  if (getMuted()) toggleMute();
  onSoundChange?.(getMuted());
  syncToUI();
}

export function initSettingsUI(opts = {}) {
  onSoundChange = opts.onSoundChange || null;
  isRunActive = opts.isRunActive || isRunActive;
  dialog = makeDialog('settings', { onOpen: syncToUI, onClose: disarmReset });

  for (const t of TABS) $('tab-' + t).addEventListener('click', () => selectTab(t));
  $('tab-game').parentElement.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => !$('page-' + t).hidden);
    const next = TABS[(i + step + TABS.length) % TABS.length];
    selectTab(next);
    $('tab-' + next).focus();
  });

  for (const r of document.getElementsByName('mode')) {
    r.addEventListener('change', () => {
      settings.planet = r.value === 'planet';
      settings.arcade = r.value === 'arcade';
      saveSettings();
      syncMode();
    });
  }

  for (const [key, sid, oid, fmt] of SLIDERS) {
    $(sid).addEventListener('input', (e) => {
      settings[key] = Number(e.target.value);
      $(oid).textContent = fmt(settings[key]);
    });
    $(sid).addEventListener('change', saveSettings); // once per drag, not per pixel
  }

  for (const [key, cid] of TOGGLES) {
    $(cid).addEventListener('change', (e) => {
      settings[key] = e.target.checked;
      saveSettings();
    });
  }

  $('set-sound').addEventListener('change', (e) => {
    unlock();
    // toggleMute flips current state; align it with the checkbox.
    if (getMuted() === e.target.checked) toggleMute();
    onSoundChange?.(getMuted());
    syncSound();
  });

  $('set-reset').addEventListener('click', onReset);

  // The Vibration API doesn't exist on iOS Safari — flag haptics as unsupported.
  if (!('vibrate' in navigator)) {
    const cb = $('set-haptics');
    cb.disabled = true;
    cb.closest('.row').querySelector('.hint').textContent = 'not supported on this device';
  }

  $('gear').addEventListener('click', dialog.open);
  $('set-close').addEventListener('click', dialog.close);
  $('set-close-top').addEventListener('click', dialog.close);
}

export function openSettings() { dialog.open(); }

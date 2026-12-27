// Shared behaviour for the Settings and Upgrades overlays: open/close, Escape,
// backdrop dismissal, focus return, and game-controller navigation.
const BACKGROUND = ['gear', 'upg-open']; // kept out of the tab order while open
let current = null;

export function makeDialog(id, { onOpen, onClose } = {}) {
  const root = document.getElementById(id);
  const panel = root.querySelector('.panel');
  let returnFocus = null;
  panel.tabIndex = -1; // initial focus target: announces the dialog, no stray ring

  const dialog = {
    root,
    open() {
      if (current) return;
      current = dialog;
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onOpen?.();
      root.classList.remove('hidden');
      for (const b of BACKGROUND) document.getElementById(b).inert = true;
      panel.focus({ preventScroll: true });
    },
    close() {
      if (current !== dialog) return;
      current = null;
      root.classList.add('hidden');
      for (const b of BACKGROUND) document.getElementById(b).inert = false;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      returnFocus = null;
      onClose?.();
    },
  };

  // Tap the dimmed backdrop to dismiss. Press and release must both land on it:
  // closing on press let the same tap fall through to the buttons underneath,
  // and a slider drag ending outside the panel must not count.
  let pressed = false;
  root.addEventListener('pointerdown', (e) => { pressed = e.target === root; });
  root.addEventListener('click', (e) => { if (pressed && e.target === root) dialog.close(); });
  return dialog;
}

export const isDialogOpen = () => current !== null;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') current?.close();
});

// ---------------- controller navigation ----------------
// Focus rings are normally keyboard-only; show them while a pad is driving.
const setPadMode = (on) => document.documentElement.classList.toggle('pad-nav', on);
document.addEventListener('pointerdown', () => setPadMode(false), true);

// Checkboxes and radios are visually hidden, so aim at the row that shows them.
const box = (el) => (el.closest('label') || el).getBoundingClientRect();

function moveFocus(root, dx, dy) {
  const from = document.activeElement;
  const items = [...root.querySelectorAll('button, input')]
    .filter((el) => !el.disabled && el.getClientRects().length > 0);
  let next = items[0];
  if (items.includes(from)) {
    const a = box(from);
    let best = Infinity;
    next = null;
    for (const el of items) {
      if (el === from) continue;
      const b = box(el);
      const gx = (b.left + b.right - a.left - a.right) / 2;
      const gy = (b.top + b.bottom - a.top - a.bottom) / 2;
      const along = gx * dx + gy * dy;
      if (along < 4) continue; // not in that direction
      const score = along + 2.5 * Math.abs(gx * dy + gy * dx);
      if (score < best) { best = score; next = el; }
    }
  }
  if (!next) return;
  next.focus({ preventScroll: true });
  (next.closest('label') || next).scrollIntoView({ block: 'nearest' });
}

// `nav` comes from GamepadInput.poll().
export function padNavigate(nav) {
  if (!current) return;
  const { dx, dy, a, b, tab } = nav;
  if (!(dx || dy || a || b || tab)) return;
  setPadMode(true);
  if (b) { current.close(); return; }

  const el = document.activeElement;
  if (tab) {
    const tabs = [...current.root.querySelectorAll('[role="tab"]')];
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const next = tabs[(i + tab + tabs.length) % tabs.length];
    if (next) { next.click(); next.focus({ preventScroll: true }); }
  } else if (dx && el?.type === 'range') {
    if (dx > 0) el.stepUp(); else el.stepDown();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (dx || dy) {
    moveFocus(current.root, dx, dx ? 0 : dy);
  } else if (a && current.root.contains(el)) {
    el.click();
  }
}

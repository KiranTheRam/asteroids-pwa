// Physical controller support via the Gamepad API (works with Xbox/PS/MFi
// controllers, incl. on iOS Safari). Polled once per frame from the game loop.
// Left stick steers/thrusts; right stick aims + fires (twin-stick); a fire
// button (RT / A / RB) fires forward; Start pauses / confirms menus. In menus
// the D-pad or left stick moves, A selects, B goes back, LB/RB switch tabs.
const DZ = 0.22;
const IDLE_PROBE_MS = 500; // how often to look for a pad when none is known
const REPEAT_DELAY = 0.38, REPEAT_EVERY = 0.11; // held-direction repeat (s)

export class GamepadInput {
  constructor() {
    this.prev = [];          // button states last frame, for edge detection
    this.eventConnected = new Set();
    this.known = false;
    this.nextProbe = 0;
    this.navDir = '';
    this.navTimer = 0;

    window.addEventListener('gamepadconnected', (e) => {
      if (e.gamepad) {
        this.eventConnected.add(e.gamepad.index);
        this.known = true;
      }
    });
    window.addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad) this.eventConnected.delete(e.gamepad.index);
      this.known = this.eventConnected.size > 0;
    });
  }

  // Returns null if no controller is present, else a normalized intent object.
  poll(dt, now) {
    // getGamepads() allocates a snapshot per call; don't pay that every frame
    // on phones that never see a controller.
    if (!this.known && now < this.nextProbe) return null;
    const gp = this._findPad();
    if (!gp) {
      this.nextProbe = now + IDLE_PROBE_MS;
      this.prev.length = 0;
      return null;
    }
    this.known = true;

    const standard = gp.mapping === 'standard';
    const btn = (i) => !!gp.buttons[i]?.pressed;
    const edge = (i) => btn(i) && !this.prev[i];

    const [lx, ly] = this._stick(gp, 0, 1);
    const [rx, ry] = this._rightStick(gp);
    const out = {
      standard,
      lx, ly, rx, ry,
      lmag: Math.hypot(lx, ly),
      rmag: Math.hypot(rx, ry),
      fire: btn(7) || btn(0) || btn(5) || btn(1), // RT / A / RB / B
      // Start/Options or Select. 10/11 are Start on some DirectInput pads but
      // the stick clicks on standard ones, where they would pause mid-fight.
      startEdge: edge(9) || edge(8) || (!standard && (edge(10) || edge(11))),
      aEdge: edge(0),
      // Planet mode: RT fires ahead, A / LT boost, B / X bomb, LB / RB weapons.
      planet: {
        fire: btn(7), boost: edge(0) || edge(6), bomb: edge(1) || edge(2),
        swap: (edge(5) ? 1 : 0) - (edge(4) ? 1 : 0),
      },
      xEdge: standard && edge(2),
      yEdge: standard && edge(3),
      nav: {
        ...this._direction(dt, btn, lx, ly, standard),
        a: edge(0), b: edge(1),
        tab: (edge(5) ? 1 : 0) - (edge(4) ? 1 : 0),
      },
    };
    for (let i = 0; i < gp.buttons.length; i++) this.prev[i] = btn(i);
    return out;
  }

  // Menu direction from the D-pad or left stick: fires once, then repeats.
  _direction(dt, btn, lx, ly, standard) {
    let dx = 0, dy = 0;
    if (standard) {
      dx = (btn(15) ? 1 : 0) - (btn(14) ? 1 : 0);
      dy = (btn(13) ? 1 : 0) - (btn(12) ? 1 : 0);
    }
    if (!dx && !dy && Math.hypot(lx, ly) > 0.55) {
      if (Math.abs(lx) > Math.abs(ly)) dx = Math.sign(lx); else dy = Math.sign(ly);
    }
    const dir = dx || dy ? `${dx},${dy}` : '';
    if (dir !== this.navDir) { this.navDir = dir; this.navTimer = REPEAT_DELAY; return { dx, dy }; }
    if (dir && (this.navTimer -= dt) <= 0) { this.navTimer = REPEAT_EVERY; return { dx, dy }; }
    return { dx: 0, dy: 0 };
  }

  _findPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let fallback = null;
    for (const p of pads) {
      if (!p) continue;
      if (p.connected || this.eventConnected.has(p.index)) return p;
      if (!fallback && this._looksLikeDirectInputPad(p)) fallback = p;
    }
    return fallback;
  }

  _looksLikeDirectInputPad(p) {
    if (!p.id) return false;
    return (p.axes && p.axes.length > 0) || (p.buttons && p.buttons.length > 0);
  }

  // Radial deadzone. Zeroing each axis separately snapped any aim within ~13°
  // of horizontal or vertical onto that axis.
  _stick(gp, ix, iy) {
    const x = gp.axes[ix] || 0, y = gp.axes[iy] || 0;
    return Math.hypot(x, y) < DZ ? [0, 0] : [x, y];
  }

  _rightStick(gp) {
    if (gp.mapping === 'standard') return this._stick(gp, 2, 3);

    // DirectInput layouts are not standardized. Prefer the common pair, then
    // fall back to the next common variant without treating trigger axes as aim.
    const a = this._stick(gp, 2, 3), b = this._stick(gp, 3, 4);
    return Math.hypot(...b) > Math.hypot(...a) ? b : a;
  }
}

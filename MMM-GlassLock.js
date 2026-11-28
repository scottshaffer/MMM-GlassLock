/* MMM-GlassLock.js
 * Liquid-glass PIN lock for MagicMirror². The whole mirror is blurred behind a keypad until the
 * right PIN is entered; it locks again when the screen saver turns the screen off
 * (MMM-PresenceScreenControl's MMM_PSC-SCREEN_POWERSTATUS), after optional idle time, or on a
 * GLASSLOCK_LOCK notification. PINs are checked by the node_helper, which also throttles misses.
 *
 * The overlay lives directly on <body> (above every region); the module's own region slot only
 * holds an optional "lock now" button.
 */
/* global config */

Module.register("MMM-GlassLock", {
  defaults: {
    pin: "", // 4-8 digits, e.g. "2468" (as a string so leading zeros survive)
    lockOnStart: true, // locked when the mirror starts or the page reloads
    lockOnScreenOff: true, // lock when MMM-PresenceScreenControl turns the screen off
    screenNotifications: ["MMM_PSC-SCREEN_POWERSTATUS", "MMM_PIR-SCREEN_POWERSTATUS"],
    idleLockMinutes: 0, // also lock after this long without touch/mouse/keys (0 = off)
    maxAttempts: 5, // wrong tries before the keypad pauses
    lockoutSeconds: 30, // pause length; doubles on each further lockout (up to 8x)

    blur: 28, // px of blur over the mirror while locked
    dim: 0.25, // 0-1 darkening over the blur
    showClock: true, // time and date above the keypad
    timeFormat: null, // 12 | 24; null follows MagicMirror's global timeFormat
    locale: null, // null follows MagicMirror's global language
    timeZone: null, // IANA zone; null uses the system zone
    title: "Enter PIN",
    showLockButton: true, // small glass "lock" button in the module's position
    tapShieldMs: 400, // after unlocking, ignore taps this long after the finger lifts
    performanceProfile: "auto", // auto | pi | full ("pi" = static blur, no key animation)
    blurMode: "auto" // auto | static | live. static blurs the mirror once (fast on a Pi);
    // live uses backdrop-filter, which re-blurs the whole screen on every change. auto = static on "pi"
  },

  getStyles() {
    return [this.file("MMM-GlassLock.css")];
  },

  start() {
    Log.info(`[${this.name}] Starting module`);
    this.pinLength = String(this.config.pin || "").length;
    this.enabled = /^\d{4,8}$/.test(String(this.config.pin || ""));
    if (!this.enabled) {
      Log.error(`[${this.name}] No valid PIN set (config.pin must be 4-8 digits) - the lock is disabled.`);
    }
    this.locked = false;
    this.entry = "";
    this.pending = null; // request id awaiting a result
    this.lockoutUntil = 0;
    this.refs = null;
    this.timers = { clock: null, idle: null, lockout: null, msg: null };
    this.profile = this._resolveProfile();
    const bm = String(this.config.blurMode || "auto").toLowerCase();
    this.blurMode = bm === "live" || bm === "static" ? bm : this.profile === "pi" ? "static" : "live";
    this.sendSocketNotification("GLASSLOCK_CONFIG", {
      pin: String(this.config.pin || ""),
      maxAttempts: this.config.maxAttempts,
      lockoutSeconds: this.config.lockoutSeconds
    });
    this._buildFormatters();
  },

  /* ---------- notifications ---------- */

  notificationReceived(notification, payload) {
    if (notification === "DOM_OBJECTS_CREATED") {
      this._buildOverlay();
      this._bindActivity();
      if (this.config.lockOnStart) this.lock("start");
      return;
    }
    if (notification === "GLASSLOCK_LOCK") {
      this.lock("notification");
      return;
    }
    if (
      this.config.lockOnScreenOff &&
      Array.isArray(this.config.screenNotifications) &&
      this.config.screenNotifications.includes(notification) &&
      this._isOff(payload)
    ) {
      this.lock("screen off");
    }
  },

  socketNotificationReceived(notification, payload) {
    if (notification !== "GLASSLOCK_RESULT" || !payload || payload.id !== this.pending) return;
    this.pending = null;
    if (payload.ok) {
      this.unlock();
    } else if (payload.reason === "lockout") {
      this._startLockout(payload.retryInMs || 0);
    } else if (payload.reason === "wrong") {
      this._wrong(payload.attemptsLeft);
    } else {
      this._clearEntry();
      this._message("PIN not set up");
    }
  },

  _isOff(payload) {
    if (payload && typeof payload === "object") {
      if ("on" in payload) return payload.on === false;
      if ("state" in payload) return payload.state === false || payload.state === "off";
    }
    return payload === false || payload === 0 || payload === "false" || payload === "off";
  },

  /* ---------- module slot: lock button ---------- */

  getDom() {
    const wrap = document.createElement("div");
    wrap.className = "gl-slot";
    if (!this.enabled || !this.config.showLockButton) return wrap;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "gl-lock-btn";
    btn.setAttribute("aria-label", "Lock the mirror");
    btn.innerHTML = this._lockSvg();
    btn.addEventListener("click", () => this.lock("button"));
    wrap.appendChild(btn);
    return wrap;
  },

  /* ---------- lock / unlock ---------- */

  lock(reason) {
    if (!this.enabled || !this.refs) return;
    this._endShield();
    this._clearIdle();
    Array.from(this.refs.pad.children).forEach((k) => k.classList.remove("gl-pressed"));
    this._clearEntry();
    this._message("");
    if (!this.locked) Log.info(`[${this.name}] Locked (${reason})`);
    this.locked = true;
    document.body.classList.add("gl-locked");
    if (this.blurMode === "static") document.body.classList.add("gl-blur-static");
    this.refs.overlay.classList.add("gl-show");
    this.refs.overlay.setAttribute("aria-hidden", "false");
    this._tickClock();
    this.sendNotification("GLASSLOCK_STATE", { locked: true, reason });
  },

  unlock() {
    if (!this.refs) return;
    Log.info(`[${this.name}] Unlocked`);
    this.locked = false;
    this._clearEntry();
    this._message("");
    document.body.classList.remove("gl-locked", "gl-blur-static");
    this.refs.overlay.classList.remove("gl-show");
    this.refs.overlay.setAttribute("aria-hidden", "true");
    this._shieldTap();
    clearTimeout(this.timers.clock);
    this._armIdle();
    this.sendNotification("GLASSLOCK_STATE", { locked: false });
  },

  /* ---------- keypad ---------- */

  press(key) {
    if (!this.locked || this.pending || Date.now() < this.lockoutUntil) return;
    if (key === "back") {
      this.entry = this.entry.slice(0, -1);
    } else if (key === "clear") {
      this.entry = "";
    } else if (/^\d$/.test(key) && this.entry.length < this.pinLength) {
      this.entry += key;
    }
    this._message("");
    this._renderDots();
    if (this.entry.length === this.pinLength) this._submit();
  },

  _submit() {
    this.pending = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.sendSocketNotification("GLASSLOCK_TRY", { id: this.pending, pin: this.entry });
  },

  _wrong(attemptsLeft) {
    const panel = this.refs.panel;
    panel.classList.remove("gl-shake");
    void panel.offsetWidth; // restart the animation
    panel.classList.add("gl-shake");
    this.refs.dots.classList.add("gl-error");
    clearTimeout(this.timers.msg);
    this.timers.msg = setTimeout(() => {
      this.refs.dots.classList.remove("gl-error");
      this._clearEntry();
    }, 650);
    this._message(attemptsLeft === 1 ? "Wrong PIN - 1 try left" : "Wrong PIN");
  },

  _startLockout(ms) {
    this._clearEntry();
    this.lockoutUntil = Date.now() + ms;
    this.refs.pad.classList.add("gl-disabled");
    const tick = () => {
      const left = Math.ceil((this.lockoutUntil - Date.now()) / 1000);
      if (left <= 0) {
        this.lockoutUntil = 0;
        this.refs.pad.classList.remove("gl-disabled");
        this._message("");
        return;
      }
      this._message(`Too many tries - wait ${left}s`);
      this.timers.lockout = setTimeout(tick, 250);
    };
    clearTimeout(this.timers.lockout);
    tick();
  },

  _clearEntry() {
    this.entry = "";
    this._renderDots();
  },

  _renderDots() {
    if (!this.refs) return;
    this.refs.dotEls.forEach((d, i) => d.classList.toggle("gl-filled", i < this.entry.length));
  },

  _message(text) {
    if (this.refs) this.refs.msg.textContent = text;
  },

  /* ---------- idle lock ---------- */

  _bindActivity() {
    if (this._activityBound) return;
    this._activityBound = true;
    // Fingers/buttons currently down, so the unlock shield knows when the last tap is released.
    this.pointersDown = new Set();
    window.addEventListener("pointerdown", (e) => this.pointersDown.add(e.pointerId), true);
    ["pointerup", "pointercancel"].forEach((ev) =>
      window.addEventListener(ev, (e) => {
        this.pointersDown.delete(e.pointerId);
        if (this.shield && this.pointersDown.size === 0) this.shield.released();
      }, true)
    );
    const onAct = () => {
      if (!this.locked) this._armIdle();
    };
    ["pointerdown", "touchstart", "mousemove", "keydown", "wheel"].forEach((ev) =>
      window.addEventListener(ev, onAct, { passive: true, capture: true })
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (!this.locked) return;
        if (/^\d$/.test(e.key)) this.press(e.key);
        else if (e.key === "Backspace") this.press("back");
        else if (e.key === "Escape") this.press("clear");
        else return;
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );
  },

  /* ---------- unlock shield ----------
   * The PIN is complete on the last key's pointerdown and the unlock can arrive before that
   * finger lifts. Without this, the lift (and the click the browser makes from it) would land on
   * whatever is under the key - e.g. a calendar event. So after unlocking, the invisible overlay
   * keeps catching input, and stray up/click events are swallowed, until every pointer is up
   * plus `tapShieldMs` (capped at 3 s in case a pointerup never arrives).
   */
  _shieldTap() {
    this._endShield();
    const ov = this.refs.overlay;
    const swallow = (e) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
    const events = ["click", "dblclick", "mouseup", "pointerup", "touchend", "contextmenu"];
    events.forEach((ev) => window.addEventListener(ev, swallow, true));
    ov.classList.add("gl-shield");
    const ms = Math.max(0, Number(this.config.tapShieldMs) || 0);
    const shield = {
      timer: null,
      cap: setTimeout(() => this._endShield(), 3000),
      released: () => {
        clearTimeout(shield.timer);
        shield.timer = setTimeout(() => this._endShield(), ms);
      },
      end: () => {
        clearTimeout(shield.timer);
        clearTimeout(shield.cap);
        events.forEach((ev) => window.removeEventListener(ev, swallow, true));
        ov.classList.remove("gl-shield");
      }
    };
    this.shield = shield;
    if (!this.pointersDown || this.pointersDown.size === 0) shield.released();
  },

  _endShield() {
    if (!this.shield) return;
    const s = this.shield;
    this.shield = null;
    s.end();
  },

  _armIdle() {
    this._clearIdle();
    const min = Number(this.config.idleLockMinutes) || 0;
    if (min > 0) this.timers.idle = setTimeout(() => this.lock("idle"), min * 60000);
  },

  _clearIdle() {
    clearTimeout(this.timers.idle);
    this.timers.idle = null;
  },

  /* ---------- overlay ---------- */

  _buildOverlay() {
    if (this.refs || !this.enabled) return;
    const el = (tag, cls, parent) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (parent) parent.appendChild(n);
      return n;
    };

    const overlay = el("div", "MMM-GlassLock-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Mirror locked");
    overlay.setAttribute("aria-hidden", "true");
    if (this.profile === "pi") overlay.classList.add("gl-pi");
    overlay.classList.add(this.blurMode === "static" ? "gl-static" : "gl-live");
    const blur = Math.max(0, Number(this.config.blur) || 0);
    // On body so the static mode's region blur can read it too.
    document.body.style.setProperty("--gl-blur", `${this.profile === "pi" ? Math.min(blur, 18) : blur}px`);
    overlay.style.setProperty("--gl-dim", String(Math.min(1, Math.max(0, Number(this.config.dim) || 0))));
    // The overlay covers the whole screen, so touches land on it, never on the modules below.
    // Events still bubble to window, so MMM-PresenceScreenControl keeps counting touches.

    const panel = el("div", "gl-panel", overlay);
    panel.addEventListener("animationend", () => panel.classList.remove("gl-shake"));

    let time = null;
    let date = null;
    if (this.config.showClock) {
      time = el("div", "gl-time", panel);
      date = el("div", "gl-date", panel);
    }
    const icon = el("div", "gl-icon", panel);
    icon.innerHTML = this._lockSvg();
    el("div", "gl-prompt", panel).textContent = this.config.title;

    const dots = el("div", "gl-dots", panel);
    const dotEls = [];
    for (let i = 0; i < this.pinLength; i++) dotEls.push(el("span", "gl-dot", dots));

    const pad = el("div", "gl-pad", panel);
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"].forEach((k) => {
      const b = el("button", `gl-key${/^\d$/.test(k) ? "" : " gl-key-fn"}`, pad);
      b.type = "button";
      b.dataset.key = k;
      if (k === "back") {
        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5l5 5m0-5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
        b.setAttribute("aria-label", "Delete");
      } else if (k === "clear") {
        b.textContent = "Clear";
      } else {
        b.textContent = k;
      }
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        b.classList.add("gl-pressed");
        this.press(k);
      });
      const up = () => b.classList.remove("gl-pressed");
      b.addEventListener("pointerup", up);
      b.addEventListener("pointerleave", up);
      b.addEventListener("pointercancel", up);
    });

    const msg = el("div", "gl-msg", panel);
    msg.setAttribute("aria-live", "polite");

    document.body.appendChild(overlay);
    this.refs = { overlay, panel, time, date, dots, dotEls, pad, msg };
  },

  _tickClock() {
    clearTimeout(this.timers.clock);
    if (!this.refs || !this.refs.time || !this.locked) return;
    const now = new Date();
    this.refs.time.textContent = this.fmtTime.format(now).replace(/\s?[AP]M$/i, "");
    this.refs.date.textContent = this.fmtDate.format(now);
    this.timers.clock = setTimeout(() => this._tickClock(), 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
  },

  _buildFormatters() {
    const g = typeof config !== "undefined" ? config : {};
    const locale = this.config.locale || g.locale || g.language || undefined;
    const tf = this.config.timeFormat || g.timeFormat || 12;
    const zone = this.config.timeZone ? { timeZone: this.config.timeZone } : {};
    this.fmtTime = new Intl.DateTimeFormat(locale, Object.assign({ hour: "numeric", minute: "2-digit", hour12: Number(tf) !== 24 }, zone));
    this.fmtDate = new Intl.DateTimeFormat(locale, Object.assign({ weekday: "long", month: "long", day: "numeric" }, zone));
  },

  _resolveProfile() {
    const p = String(this.config.performanceProfile || "auto").toLowerCase();
    if (p === "pi" || p === "full") return p;
    const nav = typeof navigator !== "undefined" ? navigator : {};
    const hint = `${nav.userAgent || ""} ${nav.platform || ""}`;
    return /aarch64|armv7|armv8|arm64|raspberry|linux arm/i.test(hint) ? "pi" : "full";
  },

  _lockSvg() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15.4" r="1.4" fill="currentColor"/></svg>';
  }
});

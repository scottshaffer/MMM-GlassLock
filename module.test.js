/* Tests for MMM-GlassLock (pin-guard + front-end flow with a minimal fake DOM). Run: npm test */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { PinGuard, isValidPin } = require("./pin-guard");

/* ---------- pin-guard ---------- */

test("valid PINs are 4-8 digits", () => {
  assert.ok(isValidPin("0420"));
  assert.ok(isValidPin(12345678));
  assert.ok(!isValidPin("123"));
  assert.ok(!isValidPin("12a4"));
  assert.ok(!isValidPin(""));
});

test("right PIN unlocks, wrong PIN counts down", () => {
  const g = new PinGuard({ pin: "2468", maxAttempts: 3 });
  assert.deepEqual(g.check("1111"), { ok: false, reason: "wrong", attemptsLeft: 2 });
  assert.deepEqual(g.check("2468"), { ok: true });
  assert.equal(g.check("1111").attemptsLeft, 2, "success resets the counter");
});

test("lockout after max misses, doubling, and refused even with the right PIN", () => {
  let t = 1000;
  const g = new PinGuard({ pin: "2468", maxAttempts: 2, lockoutSeconds: 30 }, () => t);
  g.check("0000");
  assert.deepEqual(g.check("0000"), { ok: false, reason: "lockout", retryInMs: 30000 });
  assert.equal(g.check("2468").reason, "lockout");
  t += 30000;
  g.check("0000");
  assert.equal(g.check("0000").retryInMs, 60000, "second lockout doubles");
  t += 60000;
  assert.deepEqual(g.check("2468"), { ok: true });
});

test("re-sending the same PIN keeps the throttle; a new PIN resets it", () => {
  const g = new PinGuard({ pin: "2468", maxAttempts: 3 });
  g.check("0000");
  g.configure({ pin: "2468", maxAttempts: 3 });
  assert.equal(g.check("0000").attemptsLeft, 1);
  g.configure({ pin: "1357", maxAttempts: 3 });
  assert.equal(g.check("0000").attemptsLeft, 2);
});

test("no PIN configured never unlocks", () => {
  assert.equal(new PinGuard({}).check("").reason, "nopin");
});

/* ---------- front end ---------- */

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this._classes = new Set();
    this.attrs = {};
    this.listeners = {};
    this.dataset = {};
    this.style = { setProperty: (k, v) => (this.style[k] = v) };
    this.textContent = "";
    this.innerHTML = "";
    this.offsetWidth = 0;
    this.classList = {
      add: (...c) => c.forEach((x) => this._classes.add(x)),
      remove: (...c) => c.forEach((x) => this._classes.delete(x)),
      contains: (c) => this._classes.has(c),
      toggle: (c, on) => (on ? this._classes.add(c) : this._classes.delete(c))
    };
  }
  set className(v) {
    this._classes = new Set(`${v}`.split(/\s+/).filter(Boolean));
  }
  get className() {
    return [...this._classes].join(" ");
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  appendChild(c) {
    this.children.push(c);
    return c;
  }
  addEventListener(ev, fn) {
    (this.listeners[ev] = this.listeners[ev] || []).push(fn);
  }
  fire(ev) {
    const e = { preventDefault() {}, stopPropagation() {} };
    (this.listeners[ev] || []).forEach((fn) => fn(e));
  }
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) {
      const r = c.find(pred);
      if (r) return r;
    }
    return null;
  }
}

function setup(overrides = {}) {
  const body = new FakeElement("body");
  const sent = [];
  const sock = [];
  const timers = [];
  const sandbox = {
    Module: { register: (n, d) => (sandbox.def = d) },
    Log: { info() {}, log() {}, warn() {}, error() {} },
    config: { language: "en-US", timeFormat: 12 },
    window: {
      listeners: {},
      addEventListener(ev, fn) {
        (this.listeners[ev] = this.listeners[ev] || []).push(fn);
      },
      removeEventListener(ev, fn) {
        this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn);
      },
      fire(ev, extra = {}) {
        const e = Object.assign({ stopped: false, cancelable: true, stopPropagation() { this.stopped = true; }, preventDefault() {} }, extra);
        (this.listeners[ev] || []).slice().forEach((fn) => fn(e));
        return e;
      }
    },
    navigator: { userAgent: "x86_64" },
    document: { createElement: (t) => new FakeElement(t), body },
    Intl,
    Date,
    Math,
    setTimeout: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeout: (id) => id && timers[id - 1] && (timers[id - 1].fn = () => {})
  };
  vm.createContext(sandbox);
  const file = path.join(__dirname, "MMM-GlassLock.js");
  vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  const m = Object.assign({}, sandbox.def, {
    name: "MMM-GlassLock",
    config: Object.assign({}, sandbox.def.defaults, { pin: "2468" }, overrides),
    file: (f) => f,
    sendNotification: (n, p) => sent.push([n, p]),
    sendSocketNotification: (n, p) => sock.push([n, p])
  });
  m.start();
  m.notificationReceived("DOM_OBJECTS_CREATED");
  const overlay = body.children[0];
  const key = (k) => overlay.find((e) => e.dataset && e.dataset.key === k);
  return { m, body, overlay, sent, sock, key, win: sandbox.window, timers };
}

test("locked at start: body blurred, overlay shown, PIN sent to helper", () => {
  const { m, body, overlay, sock } = setup();
  assert.ok(m.locked);
  assert.ok(body.classList.contains("gl-locked"));
  assert.ok(overlay.classList.contains("gl-show"));
  assert.equal(sock[0][0], "GLASSLOCK_CONFIG");
  assert.equal(sock[0][1].pin, "2468");
});

test("typing the PIN length submits once; correct result unlocks", () => {
  const { m, body, overlay, sock, key } = setup();
  ["2", "4", "6"].forEach((k) => key(k).fire("pointerdown"));
  assert.equal(sock.length, 1, "nothing submitted before the last digit");
  key("8").fire("pointerdown");
  const [name, req] = sock[1];
  assert.equal(name, "GLASSLOCK_TRY");
  assert.equal(req.pin, "2468");
  key("1").fire("pointerdown"); // ignored while waiting
  assert.equal(sock.length, 2);
  m.socketNotificationReceived("GLASSLOCK_RESULT", { id: "someone-else", ok: true });
  assert.ok(m.locked, "results for another browser are ignored");
  m.socketNotificationReceived("GLASSLOCK_RESULT", { id: req.id, ok: true });
  assert.ok(!m.locked);
  assert.ok(!body.classList.contains("gl-locked"));
  assert.ok(!overlay.classList.contains("gl-show"));
});

test("wrong PIN shows a message and keeps it locked", () => {
  const { m, sock, key } = setup();
  ["1", "1", "1", "1"].forEach((k) => key(k).fire("pointerdown"));
  m.socketNotificationReceived("GLASSLOCK_RESULT", { id: sock[1][1].id, ok: false, reason: "wrong", attemptsLeft: 1 });
  assert.ok(m.locked);
  assert.match(m.refs.msg.textContent, /1 try left/);
});

test("backspace and clear edit the entry", () => {
  const { m, key } = setup();
  key("1").fire("pointerdown");
  key("2").fire("pointerdown");
  key("back").fire("pointerdown");
  assert.equal(m.entry, "1");
  key("clear").fire("pointerdown");
  assert.equal(m.entry, "");
});

test("screen off from MMM-PresenceScreenControl re-locks; screen on does not unlock", () => {
  const { m } = setup();
  m.unlock();
  m.notificationReceived("MMM_PSC-SCREEN_POWERSTATUS", true);
  assert.ok(!m.locked);
  m.notificationReceived("MMM_PSC-SCREEN_POWERSTATUS", false);
  assert.ok(m.locked);
  m.notificationReceived("MMM_PSC-SCREEN_POWERSTATUS", true);
  assert.ok(m.locked);
});

test("GLASSLOCK_LOCK and the lock button lock it", () => {
  const { m } = setup();
  m.unlock();
  m.notificationReceived("GLASSLOCK_LOCK");
  assert.ok(m.locked);
  m.unlock();
  const btn = m.getDom().children[0];
  btn.fire("click");
  assert.ok(m.locked);
});

test("no valid PIN: lock is disabled rather than locking you out", () => {
  const { m, body } = setup({ pin: "12" });
  assert.ok(!m.locked);
  assert.equal(body.children.length, 0);
});

test("pi profile uses the static blur; live blur can be forced", () => {
  const pi = setup({ performanceProfile: "pi" });
  assert.ok(pi.body.classList.contains("gl-blur-static"));
  assert.ok(pi.overlay.classList.contains("gl-static"));
  pi.m.unlock();
  assert.ok(!pi.body.classList.contains("gl-blur-static"));
  const live = setup({ performanceProfile: "pi", blurMode: "live" });
  assert.ok(!live.body.classList.contains("gl-blur-static"));
  assert.ok(live.overlay.classList.contains("gl-live"));
});

test("the finger that finishes the PIN can't tap through to the calendar", () => {
  const { m, sock, key, win, overlay, timers } = setup({ tapShieldMs: 400 });
  ["2", "4", "6"].forEach((k) => key(k).fire("pointerdown"));
  win.fire("pointerdown", { pointerId: 7 }); // last finger goes down...
  key("8").fire("pointerdown");
  m.socketNotificationReceived("GLASSLOCK_RESULT", { id: sock[1][1].id, ok: true }); // ...unlock arrives first
  assert.ok(!m.locked);
  assert.ok(overlay.classList.contains("gl-shield"), "invisible overlay still catches the finger");
  assert.ok(win.fire("pointerup", { pointerId: 7 }).stopped, "the lift is swallowed");
  assert.ok(win.fire("click").stopped, "and so is the click made from it");
  // the shield ends tapShieldMs after the release
  const t = timers.filter((x) => x.ms === 400).pop();
  t.fn();
  assert.ok(!overlay.classList.contains("gl-shield"));
  assert.ok(!win.fire("click").stopped, "later taps reach the mirror");
});

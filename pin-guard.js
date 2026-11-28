/* pin-guard.js
 * PIN checking for MMM-GlassLock, run in the node_helper (server side) so the keypad can't be
 * brute-forced from the browser: wrong tries are counted here, and after `maxAttempts` misses
 * the keypad is refused for `lockoutSeconds`, doubling on each further lockout (up to 8x).
 * A correct PIN resets everything.
 */
const crypto = require("crypto");

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

function isValidPin(pin) {
  return /^\d{4,8}$/.test(String(pin == null ? "" : pin));
}

class PinGuard {
  constructor(opts = {}, now = () => Date.now()) {
    this.now = now;
    this.failures = 0;
    this.lockouts = 0;
    this.lockedUntil = 0;
    this.pinHash = null;
    this.configure(opts);
  }

  configure({ pin, maxAttempts = 5, lockoutSeconds = 30 } = {}) {
    const next = isValidPin(pin) ? sha(pin) : null;
    // A changed PIN starts fresh; the same PIN sent again (another browser, a reload) keeps
    // the miss counter, so reloading the page doesn't reset the throttle.
    if (!next || !this.pinHash || !crypto.timingSafeEqual(next, this.pinHash)) {
      this.failures = 0;
      this.lockouts = 0;
      this.lockedUntil = 0;
    }
    this.pinHash = next;
    this.maxAttempts = Math.max(1, Number(maxAttempts) || 5);
    this.lockoutMs = Math.max(0, Number(lockoutSeconds) || 0) * 1000;
  }

  check(attempt) {
    const t = this.now();
    if (!this.pinHash) return { ok: false, reason: "nopin" };
    if (t < this.lockedUntil) return { ok: false, reason: "lockout", retryInMs: this.lockedUntil - t };

    if (crypto.timingSafeEqual(sha(attempt), this.pinHash)) {
      this.failures = 0;
      this.lockouts = 0;
      this.lockedUntil = 0;
      return { ok: true };
    }

    this.failures += 1;
    if (this.failures >= this.maxAttempts) {
      this.failures = 0;
      this.lockouts += 1;
      const ms = this.lockoutMs * Math.min(2 ** (this.lockouts - 1), 8);
      this.lockedUntil = t + ms;
      return { ok: false, reason: "lockout", retryInMs: ms };
    }
    return { ok: false, reason: "wrong", attemptsLeft: this.maxAttempts - this.failures };
  }
}

module.exports = { PinGuard, isValidPin };

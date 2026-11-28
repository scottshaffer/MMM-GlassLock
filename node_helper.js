/* node_helper.js for MMM-GlassLock: checks PIN attempts server side (see pin-guard.js). */
const NodeHelper = require("node_helper");
const { PinGuard } = require("./pin-guard");

module.exports = NodeHelper.create({
  start() {
    this.guard = new PinGuard();
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "GLASSLOCK_CONFIG") {
      this.guard.configure(payload || {});
    } else if (notification === "GLASSLOCK_TRY") {
      const p = payload || {};
      const result = this.guard.check(p.pin);
      if (result.reason === "lockout" || result.reason === "wrong") {
        console.log(`[MMM-GlassLock] Wrong PIN (${result.reason === "lockout" ? "keypad locked out" : `${result.attemptsLeft} tries left`})`);
      }
      // Broadcast to every browser; only the one whose request id matches acts on it.
      this.sendSocketNotification("GLASSLOCK_RESULT", Object.assign({ id: p.id }, result));
    }
  }
});

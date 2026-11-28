# MMM-GlassLock

A liquid-glass PIN lock for [MagicMirror²](https://magicmirror.builders/), built to match
MMM-GlassClock, MMM-GlassTempest and MMM-GlassMonthlyCalendar.

- The whole mirror is **blurred** behind a glass keypad until the right PIN is entered.
- It **locks again when the screen saver turns the screen off**, using
  [MMM-PresenceScreenControl](https://github.com/rkorell/MMM-PresenceScreenControl)'s
  `MMM_PSC-SCREEN_POWERSTATUS` notification (MMM-Pir's `MMM_PIR-SCREEN_POWERSTATUS` works too).
- PINs are checked in the **node_helper**, not the browser. After 5 wrong tries the keypad pauses
  for 30 s, and the pause doubles on each further lockout (up to 4 minutes).
- Follows the shared day/night look (`body.mm-day`), shows the time and date on the lock screen,
  and works with touch, a mouse, or a keyboard (digits, Backspace, Esc).
- Optional glass **lock button** to lock it on demand.

## Install

```bash
cd ~/MagicMirror/modules      # on MagicMirrorOS: the mounted modules folder, e.g. /opt/mm/mounts/modules
git clone https://github.com/scottshaffer/MMM-GlassLock
```

No npm dependencies.

### Sharing a corner with another button

MagicMirror stacks modules that share a position, so the lock button and, say, MMM-DayTheme's
preview button end up one above the other. To put them side by side on the bottom edge, add to
`css/custom.css`:

```css
.region.bottom.left .container {
  display: flex;
  align-items: flex-end;
  gap: 12px;
}
.region.bottom.left .container > .module {
  margin: 0;
}
```

## Config

```js
{
  module: "MMM-GlassLock",
  position: "bottom_right",   // where the lock button goes; the lock screen itself covers everything
  config: {
    pin: "2468"               // 4-8 digits, in quotes
  }
},
```

| Option | Default | Description |
|---|---|---|
| `pin` | `""` | 4–8 digits as a string. Without a valid PIN the lock stays **off** (and logs an error) rather than locking you out. |
| `lockOnStart` | `true` | Locked when the mirror starts or the page reloads. |
| `lockOnScreenOff` | `true` | Lock when the screen saver turns the screen off. |
| `screenNotifications` | `["MMM_PSC-SCREEN_POWERSTATUS", "MMM_PIR-SCREEN_POWERSTATUS"]` | Notifications whose `false` payload means "screen off". |
| `idleLockMinutes` | `0` | Also lock after this many minutes without touch/mouse/keys. `0` = off. |
| `maxAttempts` | `5` | Wrong tries before the keypad pauses. |
| `lockoutSeconds` | `30` | Pause length; doubles on each further lockout (up to 8×). |
| `blur` | `28` | Blur over the mirror while locked, in px (capped at 18 on the `pi` profile). |
| `dim` | `0.25` | 0–1 darkening (night) or lightening (day) over the blur. |
| `showClock` | `true` | Time and date above the keypad. |
| `timeFormat` | `null` | `12` / `24`; `null` follows MagicMirror's `timeFormat`. |
| `locale` / `timeZone` | `null` | Locale and IANA zone for the lock-screen clock. |
| `title` | `"Enter PIN"` | Prompt text. |
| `showLockButton` | `true` | Glass lock button in the module's position. |
| `tapShieldMs` | `400` | After unlocking, taps are ignored until the finger that typed the last digit lifts, plus this many ms, so it can't open a calendar event underneath. |
| `performanceProfile` | `"auto"` | `auto` / `pi` / `full`. `pi` uses a lighter static blur and no key animations so taps respond instantly. Set `"pi"` explicitly if auto-detection misses your Pi. |
| `blurMode` | `"auto"` | `static` blurs the mirror once and keeps it still (fast on a Pi). `live` uses `backdrop-filter`, which re-blurs the whole screen on every change and makes taps lag on a Pi. `auto` = `static` on the `pi` profile. |

### Notifications

| Direction | Name | Payload |
|---|---|---|
| in | `GLASSLOCK_LOCK` | — locks the mirror (e.g. from MMM-Remote-Control) |
| in | `MMM_PSC-SCREEN_POWERSTATUS` | `false` locks |
| out | `GLASSLOCK_STATE` | `{ locked: true, reason }` / `{ locked: false }` |

There is deliberately no unlock notification.

## How "locks when the screen saver kicks in" works

MMM-PresenceScreenControl broadcasts `MMM_PSC-SCREEN_POWERSTATUS: false` when it turns the
screen off. GlassLock locks right then, so the mirror is already locked when motion wakes it.
Its auto-dimmer (`autoDimmerTimeout`) doesn't send a notification, so dimming alone doesn't lock;
use `idleLockMinutes` if you want an earlier lock.

## What this protects (and what it doesn't)

It keeps people standing at the mirror from seeing or using it. It does not hide your
`config.js`: MagicMirror serves the config, PIN included, to any browser allowed by
`ipWhitelist`, so someone on your network could read the PIN from it. Keep `ipWhitelist` tight
(e.g. just `127.0.0.1` and the Docker range) if that matters to you.

## Tests

```bash
npm test
```

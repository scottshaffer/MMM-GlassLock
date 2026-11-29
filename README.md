# MMM-GlassLock

A PIN lock screen for [MagicMirror²](https://magicmirror.builders/). The whole mirror stays blurred
behind a glass keypad until someone enters the PIN, and it locks again when the screen goes to sleep.
It's styled to match [MMM-GlassClock](https://github.com/scottshaffer/MMM-GlassClock),
MMM-GlassTempest and MMM-GlassMonthlyCalendar, and works with a touchscreen, a mouse or a keyboard.

![Locked mirror, night look](screenshots/lock-night.png)

| Day look | Wrong PIN |
|---|---|
| ![Day look](screenshots/lock-day.png) | ![Wrong PIN](screenshots/wrong-pin.png) |

## Features

- Blurs everything on the mirror until the right PIN (4–8 digits) is entered
- Locks again when [MMM-PresenceScreenControl](https://github.com/rkorell/MMM-PresenceScreenControl)
  turns the screen off, so the mirror is already locked when someone walks up
- Optional lock button to lock the mirror any time

  ![Lock button](screenshots/lock-button.png)
- The PIN is checked on the Pi, not in the browser. After 5 wrong tries the keypad pauses for 30 seconds,
  and each further lockout doubles the pause (up to 4 minutes)
- Light and dark looks that follow the other Glass modules' day/night switching
- Keyboard works too: number keys, Backspace to delete, Esc to clear

## Installation

1. Clone the module into your MagicMirror `modules` folder. On MagicMirrorOS that's usually
   `/opt/mm/mounts/modules`; on a standard install it's `~/MagicMirror/modules`.

   ```bash
   cd /opt/mm/mounts/modules
   git clone https://github.com/scottshaffer/MMM-GlassLock
   ```

   There is nothing to `npm install`.

2. Add the module to `config/config.js` (see [Configuration](#configuration)).

3. Restart MagicMirror. On MagicMirrorOS: `docker restart mm`.

The mirror should come up blurred with the keypad showing. Enter your PIN to unlock it.

## Configuration

```js
{
  module: "MMM-GlassLock",
  position: "bottom_left",       // where the lock button goes; the lock screen covers the whole display
  config: {
    pin: "2468",                 // 4-8 digits, in quotes
    performanceProfile: "pi"     // on a Raspberry Pi: keeps taps responsive
  }
},
```

If the PIN is missing or isn't 4–8 digits, the lock stays off (and logs an error) rather than locking you
out.

### Options

| Option | Default | What it does |
|---|---|---|
| `pin` | `""` | The PIN: 4–8 digits, in quotes so leading zeros are kept. |
| `performanceProfile` | `"auto"` | `"pi"` gives a lighter blur that's drawn once, and no key animations. Set it on a Pi; `"auto"` usually detects one, but not always. |
| `lockOnStart` | `true` | Locked when the mirror starts or the page reloads. |
| `lockOnScreenOff` | `true` | Lock when MMM-PresenceScreenControl turns the screen off. |
| `idleLockMinutes` | `0` | Also lock after this many minutes without a touch, mouse movement or key press. `0` turns it off. |
| `maxAttempts` | `5` | Wrong tries before the keypad pauses. |
| `lockoutSeconds` | `30` | How long the keypad pauses. Doubles on each further lockout, up to 8 times as long. |
| `showLockButton` | `true` | Show the lock button at the module's position. |
| `showClock` | `true` | Show the time and date above the keypad. |
| `title` | `"Enter PIN"` | The prompt above the dots. |
| `blur` | `28` | How strongly the mirror is blurred, in pixels (at most 18 with `performanceProfile: "pi"`). |
| `dim` | `0.25` | How much the blurred mirror is darkened at night, or lightened by day (0–1). |
| `timeFormat` | `null` | `12` or `24` for the lock-screen clock. `null` uses MagicMirror's own setting. |
| `locale`, `timeZone` | `null` | Language and time zone for the lock-screen clock, e.g. `"en-US"`, `"America/Chicago"`. `null` uses MagicMirror's language and the Pi's time zone. |
| `tapShieldMs` | `400` | After unlocking, taps are ignored until the finger lifts plus this many milliseconds, so the last tap doesn't open something on the mirror. Raise it if a tap still gets through. |
| `blurMode` | `"auto"` | `"static"` blurs the mirror once (fast). `"live"` keeps re-blurring it, which looks the same but makes taps lag on a Pi. `"auto"` picks `"static"` with `performanceProfile: "pi"`. |

## Locking when the screen sleeps

This needs [MMM-PresenceScreenControl](https://github.com/rkorell/MMM-PresenceScreenControl) (or
MMM-Pir). When it turns the screen off, GlassLock locks, so the mirror is already locked when motion
wakes the screen. Locking doesn't stop the screen from sleeping; it turns off on its usual timer.

Its auto-dimmer doesn't tell other modules when it dims, so dimming alone won't lock the mirror. Use
`idleLockMinutes` if you want it to lock sooner.

## Troubleshooting

**Taps on the keypad are slow.** Set `performanceProfile: "pi"`. Without it, a Pi may re-blur the
whole screen on every tap.

**The lock button sits higher than the bottom edge.** Two things push it up:
- **Another module in the same position.** MagicMirror stacks modules that share a position, and a
  module that shows nothing still takes up space. Give the other module a different position, or
  remove its `position` if it doesn't need one.
- **A module in `bottom_bar`.** MagicMirror places the bottom corners on top of the `bottom_bar`
  row, so even an invisible module there (MMM-PresenceScreenControl with `style: 0`, for example)
  pushes the button up. Move that module to `middle_center`.

**The mirror doesn't lock when the screen turns off.** Check that MMM-PresenceScreenControl is in
`config.js` and that `lockOnScreenOff` isn't `false`.

**`git pull` refuses to update because of local changes.** If you haven't changed any files,
permission changes are the likely cause. Run `git config core.fileMode false` in the module's
folder, then pull again.

## Security

This keeps people standing at the mirror from seeing or using it. It doesn't hide the PIN from your
network: MagicMirror sends `config.js`, PIN included, to any browser its `ipWhitelist` allows. If that
matters, limit `ipWhitelist` to the Pi itself (`127.0.0.1`, `::1`) and your Docker network.

## Notifications

For other modules, or MMM-Remote-Control:

| Direction | Notification | Payload |
|---|---|---|
| Received | `GLASSLOCK_LOCK` | None. Locks the mirror. |
| Received | `MMM_PSC-SCREEN_POWERSTATUS`, `MMM_PIR-SCREEN_POWERSTATUS` | `false` (screen off) locks the mirror. The list can be changed with `screenNotifications`. |
| Sent | `GLASSLOCK_STATE` | `{ locked: true, reason }` or `{ locked: false }` |

There's no unlock notification on purpose: the only way in is the PIN.

## Updating

```bash
cd /opt/mm/mounts/modules/MMM-GlassLock
git pull
docker restart mm
```
## Credits

This module was largely developed by Claude Opus

## Development

`npm test` runs the tests (Node 18 or later).

# Testing on a real iPad from a Mac

`scripts/ipad-real.mjs` runs the iPad checks of [ipad-automated-checks.md](manual-checks/ipad-automated-checks.md) by itself: it taps, holds, drags and pinches in Safari on your own iPad, and writes a report. It uses `safaridriver`, which comes with macOS.

## Set up once

1. **On the iPad:** Settings → Apps → Safari → Advanced: turn on **Remote Automation** and **Web Inspector**.
2. **Connect** the iPad to the Mac by USB cable and tap **Trust** on the iPad.
3. **On the Mac,** in Terminal: `safaridriver --enable` (asks for your password).
4. **Node 20 or later** is needed (`node --version` shows yours; get it from https://nodejs.org).
5. Get the project: `git clone https://github.com/baseq/light-studio.git`, or `git pull` if you have it. `npm install` is not needed.

## Run

Unlock the iPad, hold it or lay it in **landscape**, and set Settings → Display & Brightness → Auto-Lock to **Never** for the run. Then, in the project folder:

```sh
node scripts/ipad-real.mjs --only T11     # a quick first try
node scripts/ipad-real.mjs                # everything: about 20 to 30 minutes
```

Don't touch the iPad while it runs. Safari opens an automation window; it does not use your own tabs or scenes. Ctrl+C stops the run.

| Option | What it does |
|---|---|
| `--only T01,T07` | Runs just these tests |
| `--list` | Lists the tests |
| `--url http://…/` | Tests another address instead of the published site |
| `--udid …` | Picks one iPad when several are connected |

The report is in `ipad-report/<date and time>/report.md`, with a screenshot of each test beside it. Reports are not committed.

## What it does not test

- **The iPad's file picker:** T07 and T08 hand the model file to the app directly.
- **Pinching** (T39): Safari's driver has one finger only. The report says "by hand"; try a pinch in the Plan yourself.
- **The on-screen keyboard:** values are put into the fields.
- **Turning the iPad** (T48), **the home screen, offline, Notification Centre** (T60 to T65) and everything in the document's part 4, which needs a person.
- **Whether it looks right:** look through the screenshots, T08's above all.

## If it doesn't start

| Message | Try |
|---|---|
| `safaridriver does not answer` | `safaridriver --enable` |
| `The iPad did not start a session` | Unlock the iPad, check both Safari settings, unplug and plug in again, tap **Trust**. If it goes on, restart Safari on the iPad |
| `The iPad is in portrait` | Turn it to landscape and start again |
| Nearly every test fails on a tap | Send `results.json` and a screenshot: the script may be touching beside the controls on this iPadOS version |

On iPadOS 27.2.1 Safari's driver keeps the finger down until told to let go, and then lifts it at the corner of the page. The script corrects both, and the top of the report says what it found.

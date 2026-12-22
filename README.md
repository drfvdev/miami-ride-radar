# Miami Ride Radar

A phone-first guide to large Miami-Dade events and when their crowds are likely to need rides, for Uber and Lyft drivers.

**Live website:** https://drfvdev.github.io/miami-ride-radar/

## What the site does

- **Today first.** Opens on today's events. Each one leads with the suggested pickup window, then the event, venue, start time and official end time, and one-tap Waze, Google Maps and Details buttons.
- **Live game tracking.** For HEAT, Panthers, Dolphins, Hurricanes, Marlins and Inter Miami games at local venues, the app reads ESPN's public scoreboard every minute and the game clock every 4 seconds while open, and counts down between readings without ever passing the official time. A game running long shows "Game on · 2OT · pickups at the final whistle" instead of "passed", and when it goes final the pickup window restarts from that moment (2.5 hours).
- **Radar.** An instrument-style radar of Miami-Dade and Broward: dot-matrix land, live sweep, and a target marker at each listed venue with its pickup status. Tap a target to lock it and get Waze or Google Maps. "Locate me" puts the driver at the centre with live distance and direction to every event (the site only asks the phone for location when tapped). 10/25/40-mile range. Listings reload by themselves every 10 minutes while the app is open.
- **Live status.** Each window shows "Pickups start in 2h 15m", "Pickup window open · 40 min left" or "Window passed · crowds may still be leaving". Statuses refresh every 30 seconds. The day runs until 4 AM, like the Uber and Lyft earnings day: everything from that day stays on the Today screen until then. Events whose suggested window has passed move to a "Window passed" section, still with their address and Waze and Google Maps buttons.
- **Pickup windows at a glance.** When two or more events share the day, a timeline shows their windows against a "now" marker so overlaps stand out.
- **What's next.** Below today: Tomorrow, This week / This weekend (or Next week / Next weekend), then the next few later events.
- **Upcoming.** Search, area and type filters, 7-day / 30-day / all ranges, and a "High only" toggle.
- **Calendar.** Month view with a dot per event (amber = high opportunity). Tap a day to list its events.
- **Event details.** A bottom sheet with the pickup window (marked as an estimate), start time, official end (or "Not published"), opportunity level, address, traffic notes, Waze / Maps, add-to-calendar (.ics with a 30-minute reminder), share and the official page.
- **Data freshness.** The footer shows when listings were last updated. If the feed is more than 48 hours old, a warning appears at the top.
- **Light and dark themes.** Dark is the default for night driving, unless the phone is set to light. The choice is remembered.
- **Home screen.** Includes a web app manifest and icon for "Add to Home Screen".
- **Links.** `#today`, `#upcoming`, `#calendar` and `#event=<id>` work with the back button and can be shared.

## Status

| Part | State |
|---|---|
| Website (this repo, GitHub Pages) | Working, tested at phone and desktop widths in both themes |
| `events.json` feed | 23 events researched by hand on October 17, 2026, plus automatic updates since |
| Automatic feed updates (3 runs a day) | **Working.** Claude cloud routine, first successful run Oct 17, 2026 ([8b9437e](https://github.com/drfvdev/miami-ride-radar/commit/8b9437e), 2 events added) |
| Advance email alerts | **Working.** Sent "2 new major events" on Oct 17, 2026 after that run ([Action run](https://github.com/drfvdev/miami-ride-radar/actions/runs/39066762572)) |
| Day-before email alerts | **Delivery tested** with a test email on Oct 17, 2026 ([Action run](https://github.com/drfvdev/miami-ride-radar/actions/runs/39066141812)). First scheduled send is Oct 18 |
| Opportunity levels (High/Medium) | Editorial judgment based on venue size and event type, not live demand data |
| Verified rideshare pickup zones | Not built. Directions go to the venue address |

## Event data

The page reads `events.json` on load and when the refresh button is tapped. Fields:

| Field | Meaning |
|---|---|
| `id`, `title`, `date` | Required. `date` is `YYYY-MM-DD` in Miami time |
| `date_end` | Last day of a multi-day event |
| `start` | Scheduled start, `HH:MM` 24-hour |
| `end`, `end_date`, `end_verified` | Official end. Shown only when `end_verified` is `true`. `end_date` marks an end after midnight |
| `window` | Suggested pickup window as text, for example `10:15–11:45 PM` or `10:30 PM–12:15 AM` |
| `window_start`, `window_end` | Optional `HH:MM` 24-hour times. When present they are used instead of parsing `window` |
| `window_type` | How the window was estimated, such as `rough planning estimate` |
| `priority` | `High` or `Medium` |
| `category`, `area`, `venue`, `address`, `note`, `source` | Display details. `source` must be an `https://` link |

Countdowns and the timeline need a window in one of the formats above. Free text such as "Multiple daytime departures" still displays, but without a countdown. An early-morning window for an evening event (for example `3:15–4:30 AM` for a 4 PM festival) is treated as the following night.

A pickup window is an estimate, never a verified departure time or an earnings prediction.

## Automation

Two parts, each with one job:

1. **Daily research (Claude cloud routine).** The routine [Miami Ride Radar daily event update](https://claude.ai/code/routines/trig_01MopH7XRWWHsRKJi1KRtWdb) runs three times a day, at about 8 AM, 1 PM and 6 PM Miami time (cron `CRON_TZ=America/New_York 0 8,13,18 * * *`), in the claude.ai cloud. The 1 PM and 6 PM runs focus on same-day changes, the venues the quick check can't read, and `research/quick-leads.json` ([`scripts/RESEARCH.md`](scripts/RESEARCH.md) section 0); each run pulls and rebases before pushing because the quick check also commits `events.json`. Your Mac does not need to be on. It follows [`scripts/RESEARCH.md`](scripts/RESEARCH.md): it works through a checklist of every major venue in Miami-Dade and Broward (stadiums, arenas, amphitheaters, clubs, the convention center), ticket sites, international soccer (including Haiti and other national-team friendlies) and Haitian, Caribbean and Latin community events. It covers events of roughly 5,000+ people in the next 14 days and stadium-size events up to 60 days out, confirms each on an official or primary ticket page, and takes exact home-game times for the HEAT, Dolphins, Hurricanes, Panthers, Inter Miami and Marlins from the leagues' schedule feeds ([`scripts/league_schedules.py`](scripts/league_schedules.py)). It also covers brand and pop-culture takeovers (launch parties, celebrity-hosted nights, pop-ups), party ticket sites (Eventbrite, Posh, DICE, Resident Advisor, Shotgun, Tixr), Reddit and X searches, and `research/social-leads.json` when a morning job on the owner's Mac has written it (leads are always confirmed on official sources before listing). When a big non-sports event in the next 7 days has no official end time, the alert email adds up to two draft Reddit questions (varied wording, at most one per subreddit per week) for the owner to post by hand; nothing is ever posted automatically ([`scripts/reddit_drafts.py`](scripts/reddit_drafts.py)). It writes its findings as proposals, with a result for every checklist item (the updater refuses to run if one is missing), and runs [`scripts/update_events.py`](scripts/update_events.py), which:
   - accepts only proposals marked confirmed on an `https://` official source
   - keeps official end times (`end_verified`) separate from estimated pickup windows, and never replaces a verified end time with an unverified one
   - computes pickup windows for when the crowd actually leaves: sports from the expected final whistle to 1.5 h after; concerts from the official end (or at least 11:30 PM for evening shows) to 2 h after, 2.5 h at stadiums; clubs and festivals from closing time to 1 h after
   - deduplicates by `id` (and by same title, date and venue)
   - never removes a listing just because research didn't find it again
   - handles cancellations (removed, with a notice) and reschedules (same `id`, new date, with a notice)
   - drops past events and sets `updated_at`

   Then it commits `events.json` to `main`.
2. **Email alerts (GitHub Action [`alerts.yml`](.github/workflows/alerts.yml)).** It sends through Gmail from and to the `GMAIL_ADDRESS` secret, or to `ALERT_TO` if that's set.
   - **Advance alert:** runs whenever `events.json` changes and once a day. One email covers new High-priority events plus any cancellations and reschedules. Each event is announced once.
   - **Day-before alert:** runs daily at 14:00 UTC (10 AM Miami in daylight time, 9 AM in standard time). It covers tomorrow's events with their official end time (or "Not published") and estimated pickup window. It is sent once per date.
   - What has been sent is recorded in `alerts/state.json`.

**Setup that already exists:** repo secrets `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` (a Gmail app password from myaccount.google.com/apppasswords). The claude.ai cloud environment "Default" has network access set to **Full**, so the routine can open official event sites. With the default "Trusted" level, the routine can't verify anything and makes no changes.

**Check or run by hand**
- Research now: open the routine link above and click **Run now**. Each run's summary lists what it added, updated, skipped and why.
- Test email: GitHub → Actions → Driver alerts → **Run workflow** → mode `test`. Or from a terminal: `gh workflow run alerts.yml -R drfvdev/miami-ride-radar -f mode=test`
- Tests: `python3 -m unittest discover -s tests`
- Preview alerts without sending: `python3 scripts/alerts.py day-before --dry-run`

### Lyft/Uber bonus alerts from the driver's iPhone

When Lyft or Uber sends a bonus notification, an iPhone automation (iOS 27) starts [`.github/workflows/bonus-alert.yml`](.github/workflows/bonus-alert.yml). [`scripts/bonus_alert.py`](scripts/bonus_alert.py) reads the venue and hours, finds the event that lets out then, and saves the zone as its `bonus_zone`, which overrides our estimate. [`research/bonus-log.json`](research/bonus-log.json) records how far off our estimate was. A zone with no matching event becomes a lead in `research/quick-leads.json`; an alert that can't be read is emailed to the owner. The notification text itself is never logged or committed, because this repo is public. The phone uses a GitHub token that can only start this repo's workflows (permission "Actions: write").

### Quick check every 15 minutes (no AI)

[`.github/workflows/quick-check.yml`](.github/workflows/quick-check.yml) runs [`scripts/quick_check.py`](scripts/quick_check.py) every 15 minutes from 2 PM to 4 AM Miami time. GitHub drops most scheduled runs, so each run starts the next one after a wait timer (repo environments `quick-check-15min` and `quick-check-hourly`; no runner is used while waiting). The schedule only restarts the chain if it breaks, so scheduled runs shown as "cancelled" are normal. To stop it, disable the workflow. It reads only official, structured sources: the league schedule feeds (HEAT, Dolphins, Hurricanes, Panthers, Inter Miami, Marlins), kaseyacenter.com, and Live Nation's Kaseya Center and Hard Rock Live pages. It adds new shows in the next 14 days, fixes start times, and removes listings the official page marks cancelled or the league marks postponed, all through `update_events.py`'s rules. Amerant Bank Arena events (no start times on its page) and postponements go to `research/quick-leads.json` for the next AI research run. It commits to `main` only when something changed ("Quick check HH:MM: …") and then starts the alert workflow for new major events. Each run publishes `status.json` with `checked_at` to the `status` branch: https://raw.githubusercontent.com/drfvdev/miami-ride-radar/status/status.json

## Hosting

Static site served from the root of `main` through GitHub Pages. No build step.

- `index.html`: page structure
- `styles.css`: mobile-first layout, light and dark themes
- `app.js`: rendering, filters, calendar, live status, detail sheet
- `events.json`: event data
- `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`: home-screen app icons
- `og-image.jpg`: 1200×630 link-preview image for WhatsApp, iMessage and social apps (tags in `index.html`)

All times are Miami local time.

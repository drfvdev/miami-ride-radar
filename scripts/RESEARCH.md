# Daily event research (instructions for the Claude cloud routine)

You keep `events.json` for Miami Ride Radar, a calendar for an Uber/Lyft driver in Miami-Dade and
Broward. Work in this repository on branch `main`. All times are Miami local time (America/New_York).

The goal is **coverage**: every event in the next 14 days likely to draw roughly 5,000+ people, plus
stadium-size events (15,000+) up to 60 days out. A run that only re-checks what is already listed has
failed. Work through the whole checklist below before you write proposals. This takes time, which is
expected.

## 0. Afternoon runs (1 PM and 6 PM)

The routine runs at 8 AM, 1 PM and 6 PM Miami time. Every run still goes through the whole checklist and
must report every key. In the 1 PM and 6 PM runs, spend most of the effort on what changes during the day
and what the 15-minute quick check (`scripts/quick_check.py`) cannot read:
- Hard Rock Stadium, Bayfront Park (FPL Solar Amphitheater), loanDepot park and Chase Stadium: open their
  pages or search them for anything today or tomorrow, plus new announcements.
- Every lead in `research/quick-leads.json` (for example Amerant Bank Arena events with no start time):
  confirm and list it, or say why it was skipped.
- Same-day announcements: tonight's club nights and headliners, pop-ups, launch and brand parties,
  "tonight" posts from venues and promoters.
- Tonight's events already listed: changed start times, delays, cancellations, and newly published end
  times or curfews.
A quick look is enough for items with nothing new since the morning run, but say what you checked.

## 1. Checklist: go through every item

Each item has a key in backticks. Your proposals must include a `coverage` entry for **every** key
saying which page or search you used and what you found, for example
`"kaseyacenter.com/events: 3 events, 1 new"` or `"page blocked; searched \"Fillmore Miami Beach December
2026\": nothing in range"`. `update_events.py` refuses to write anything if a key is missing, if a line
names no page (URL or domain) and no quoted search, or if the same line is pasted under more than two
keys. "Covered by searches" is not a result.

**Split the work across at least 4 parallel subagents** (for example: venues A–H, venues I–O plus
nightlife and festivals, ticket and party platforms plus trending activations, soccer plus community plus
social). Give each its keys and ask for one evidence line per key plus every event it found, with source
URLs. A run that does the whole list alone in a minute or two skips things.

**Start with the league feeds** (`league-feeds`). Run:

```bash
python3 scripts/league_schedules.py > /tmp/sports.json
```

It pulls exact local home-game dates and start times for the HEAT, Dolphins, Hurricanes, Panthers,
Inter Miami and Marlins from the leagues' schedule feeds. Copy its `events` into your proposals as they
are: they are confirmed, and the pickup windows get computed. Use team websites only for teams listed in
its `errors`.

**Venues.** Fetch each venue's own events page. If it won't load or shows no data, search
`"<venue>" events <month> <year>`, or try its Ticketmaster/Live Nation venue page.
- `kaseya-center`: Kaseya Center (kaseyacenter.com/events). Concerts and shows; the HEAT come from the feed.
- `hard-rock-stadium`: Hard Rock Stadium (hardrockstadium.com/events). Concerts, bowl games, soccer, F1 week.
- `chase-stadium`: Chase Stadium, Fort Lauderdale. International soccer friendlies and concerts.
- `loandepot-park`: loanDepot park. Concerts, soccer, World Baseball Classic.
- `fiu-stadium`: FIU Stadium / Pitbull Stadium.
- `amerant-bank-arena`: Amerant Bank Arena, Sunrise. Big concerts; the Panthers come from the feed.
- `watsco-center`: Watsco Center.
- `bayfront-park`: FPL Solar Amphitheater and other Bayfront Park events (bayfrontparkmiami.com/events).
- `hard-rock-live`: Hard Rock Live / Seminole Hard Rock Hollywood (casino.hardrock.com/hollywood/entertainment).
- `fillmore`: The Fillmore Miami Beach (via its Live Nation venue page).
- `arsht-center`: Adrienne Arsht Center.
- `knight-center`: James L. Knight Center.
- `miami-beach-bandshell`: Miami Beach Bandshell.
- `mana-wynwood`: Mana Wynwood and Factory Town.
- `convention-center`: Miami Beach Convention Center. Big expos, Art Basel, boat show.

**Weekly club nights** (where the 1–5 AM rides are)
- `nightlife-weekly`: list every regular club night in the **next 7 days** at the big clubs: LIV
  (livnightclub.com/miami: calendar plus FAQ hours), E11EVEN (11miami.com, open 24/7), Club Space
  (clubspace.com/events), M2 (m2miami.com/events), Story (only if it has reopened), and Hyde, Mynt or
  Basement-type venues, plus Brickell and Wynwood bar strips only if a source gives their hours. Cover
  Thursday, Friday and Saturday nights, and Sunday nights before a holiday or long weekend.
  - Hours must come from the venue's own page, or two sources that agree. If you can't confirm them,
    skip that club; never guess.
  - Category `Nightlife`. Date = the night it opens (a Saturday 11 PM–5 AM night is Saturday's date).
    Title is the named night, or the venue when there is none ("LIV — Saturday night").
  - Put the confirmed closing time in `end` with `end_verified: true`; the script sets the window from
    closing time to 1 hour after.
  - DICE (`site:dice.fm <club> <month>`) publishes official end times for Club Space, Factory Town and M2;
    the quick check also reads them. If no end is published for that night, leave `end` empty: the site
    shows "End time not confirmed". Never make up hours.
  - Always fill `start` (the door or listed start time) when the venue or ticket page gives one. Without
    a start, the site reads only windows before 5 AM as the next morning, so a no-start window starting
    at 5 AM or later would land on the wrong day: give a start, or skip the listing.
  - Priority Medium, unless a big-name headliner plays (then also list it under `nightlife`).

**Nightlife and festivals**
- `nightlife`: major ticketed nights at E11EVEN, LIV, Club Space, Story and M2 (New Year's Eve, holiday
  weekends, big-name DJs).
- `festivals`: Ultra, III Points, Rolling Loud, Art Basel week, Calle Ocho, Miami Carnival, Haitian Compas
  Festival, Jazz in the Gardens, food and wine festivals, Orange Bowl events, New Year's Eve at Bayfront Park.

**Ticket sites**
- `ticketmaster`: `Ticketmaster Miami events <this week / next week>`
- `seatgeek`: `SeatGeek Miami <month>`
- `songkick`: `Songkick Miami <month>`

**International soccer** (huge local crowds, often at Hard Rock Stadium, Chase Stadium, loanDepot park or FIU)
- `soccer-haiti`: `Haiti national team Miami <month> <year>`, `Haiti match Miami`, `Grenadiers Miami`
- `soccer-concacaf`: `CONCACAF Miami <month> <year>`, `Gold Cup Miami`, `Nations League Miami`
- `soccer-latin-friendlies`: `<Colombia|Argentina|Brazil|Mexico|Venezuela|Honduras|Jamaica|El Salvador> friendly Miami <year>`

**Community events**
- `community-haitian`: `Haitian concert Miami <month>`, `kompa Miami <month>`, `konpa festival Miami`
  (T-Vice, Carimi, Kreyol La, Harmonik, Klass, Nu-Look at Knight Center, Bayfront and Hard Rock Live)
- `community-caribbean`: `Caribbean festival Miami <month>`, `soca reggae concert Miami <month>`
- `community-latin`: `Latin concert Miami <month>`, `reggaeton Miami <month>`, `salsa bachata concert Miami`

**Guides**
- `weekend-guides`: `biggest events Miami this weekend`, `Miami events next week` (Miami New Times, Time Out
  Miami, Secret Miami, miamiandbeaches.com)

**Trending activations** (the events that don't live on a venue calendar)
- `trending-activations`: brand and pop-culture takeovers in the next 14 days: video game, movie, TV and
  album launches, brand pop-ups, celebrity-hosted parties, sponsor fan fests, watch parties. Search
  `Miami launch party <month> <year>`, `Miami takeover <month> <year>`, `celebrity hosted party Miami this
  weekend`, `Miami pop-up <month> <year>`, `<big release this month> Miami`, and read the entertainment
  pages of Miami New Times (miaminewtimes.com), WSVN Deco Drive (wsvn.com/entertainment), Local10
  (local10.com/entertainment), Time Out Miami and BizBash (bizbash.com, experiential marketing).
  Example of what this catches: the GTA VI launch week in Nov 2026 (HEAT "Vice City" night, Clevelander and
  E11EVEN/NINE1NINE launch parties, "Grand Theft Auto VI: The Festival" at Mana Wynwood).

**Party ticket platforms** (Miami, next 14 days; keep only large events, see the size rule below)
- `eventbrite`: `eventbrite.com/d/fl--miami/events/` or search `Eventbrite Miami <month> party`
- `posh`: `site:posh.vip Miami <month>`
- `dice`: `dice.fm Miami <month>` (DICE also sells festival tickets, e.g. GTA VI: The Festival)
- `resident-advisor`: `ra.co/events/us/miami`
- `shotgun`: `shotgun.live Miami <month>`
- `tixr`: `tixr.com Miami <month>`

**Social chatter** (read only: never post, vote, reply or message)
- `social-leads`: read `research/social-leads.json`. A job on the owner's Mac writes it at 6:30 AM or at its first run after the Mac wakes (research/SOCIAL_LEADS_TASK.md) from X
  (and Reddit when it can). If its `generated_at` is today, check every lead and confirm it by the
  section 2 rules before listing it; leads are never confirmation by themselves. Leads with
  `kind: "exit-report"` (posts about when a past event really ended or how long pickups ran) go in your
  summary so the owner can tune the window rules; don't change events for them. If the file is missing or
  not from today, write "no fresh leads (Mac asleep)" and carry on.
- `social-reddit`: search `site:reddit.com Miami <this weekend|tonight|event name>` covering r/Miami,
  r/MiamiBeach, r/SouthFlorida, r/FortLauderdale, r/uberdrivers and r/lyftdrivers (Miami threads):
  upcoming events, and posts about when an event let out or how bad traffic was afterward.
- `social-x`: search `site:x.com Miami party tonight`, `site:x.com Miami event traffic`, and
  `site:x.com "<event name>" set times OR ends` for the biggest events this week.

**Size rule for activations and parties.** List an event under 5,000 people only when it is part of a big
pop-culture moment (covered by two or more news outlets, or headlined by a major celebrity), because those
pull crowds to the whole block. Use priority Medium, category "Special event", and say in `note` why it
matters ("GTA VI launch week: Ocean Drive packed").

**Existing listings**
- `existing-events`: also read `research/quick-leads.json` (things the 15-minute quick check saw on official
  pages but could not confirm by itself, such as Amerant Bank Arena events with no start time) and confirm or
  skip each. Re-check every event already in `events.json` dated in the next 14 days. Is it still
  on, with the same date and start time? Has an official end time or curfew been published?

**Hunt for end times.** For every club night, party, concert and festival in the next 3 days without an
official end, search before you give up:
- the ticket page: `site:dice.fm`, `site:eventbrite.com`, `site:tixr.com`, `site:shotgun.live "<event>" Miami`
- the flyer or post: `"<event>" Miami "10PM - 5AM" OR "until 5AM" OR "set times"`, and the same with
  `site:instagram.com`, `site:facebook.com` and `site:x.com`
- leads of kind `end-time` in `research/social-leads.json`

Set `end` with `end_verified: true` only when that night's end is given by the ticket seller's event page,
by the venue's or promoter's own page or official social account, or by two independent listings that
agree. Say in `note` where it came from ("Ends 5 AM per DICE"). Otherwise leave `end` empty. Don't try to
get around a site that blocks you. In your summary, list tonight's events that still have no end time.

## 2. When an event counts as confirmed

Use `"confirmed": true` only when one of these shows the date (and start time, if listed):
- the venue's, team's, league's, federation's or promoter's own page
- a primary ticket seller's event page (Ticketmaster, Live Nation, AXS, SeatGeek, Eventbrite, the venue's box office)
- if those won't load: two independent reputable sources that agree (for example a news article plus a
  ticket listing). Name both in `note`.

You (or a subagent) must have actually opened the confirming page, or seen the date in that page's own
search snippet. A search result about a different page is not confirmation.
Use listicles, Songkick, Bandsintown and social posts to find events, then confirm them as above.
Never invent dates or times. If the start time is unknown, leave `start` empty.

## 3. Write proposals

Write `/tmp/proposals.json` (outside the repo):

```json
{
  "coverage": { "league-feeds": "12 games, 0 errors", "kaseya-center": "checked: 2 concerts, 1 new", "...": "..." },
  "events": [ {
    "id": "kebab-case-unique-id",          // reuse the existing id when updating an event
    "title": "...", "date": "YYYY-MM-DD", "date_end": "YYYY-MM-DD (multi-day only)",
    "start": "HH:MM or empty", "end": "HH:MM only if officially published, else empty",
    "end_date": "YYYY-MM-DD only if the official end is after midnight",
    "end_verified": true/false,             // true ONLY when the official end time or curfew is on an official page
    "category": "Concert|Sports|Festival|Convention|Special event|Nightlife",
    "area": "Downtown|Miami Beach|Miami Gardens|Wynwood|Fort Lauderdale|Hollywood|Sunrise|...",
    "venue": "...", "address": "street, city, FL zip",
    "priority": "High|Medium",              // High = roughly 10,000+ people or a stadium/arena sellout
    "window": "researcher's guess",         // the script replaces this for concerts, sports and clubs
    "window_type": "rough planning estimate",
    "note": "short driver tip: crowd size, closures, rideshare zone, which exit",
    "source": "https://official or ticket page",
    "confirmed": true
  } ],
  "cancellations": [ { "id": "existing-id", "source": "https://official notice", "reason": "..." } ]
}
```

Include every confirmed event you found or re-checked, both new and existing. For a rescheduled event,
keep its id and give the new date. List a cancellation only when an official source says the event is
cancelled. The script keeps existing listings it doesn't hear about.

**Pickup windows are computed by the script**, so the window covers the crowd actually leaving:
- sports: from the expected final whistle (by sport) to 1.5 h after
- concerts and shows: from the official end, or for evening shows at least 11:30 PM, to 2 h after (2.5 h at stadiums)
- clubs and festivals: from the official closing time to 1 h after
- club nights and parties with no confirmed closing time: no hours at all, the script writes "End time not
  confirmed" and ignores any window you propose. A `driver_report` (a closing time the driver saw in
  person) is kept by the script and sets the window until an official end is found
- conventions and anything else keep your window

So give accurate `start`, `category`, `venue` and `title`, and an official `end` whenever one is published.
For festivals without a published closing time and for conventions, write a realistic window yourself:
when the main crowd leaves, not when doors open.

## 4. Merge, check, commit

```bash
python3 scripts/update_events.py /tmp/proposals.json
python3 -m unittest discover -s tests
```

The script drops events that ended before today, deduplicates, protects verified end times, rejects
unconfirmed or malformed entries, computes pickup windows, queues cancellation and reschedule notices for
the alert email, and sets `updated_at`. Read its output. If it skipped something you believe is valid,
fix the proposal and rerun.

If the tests pass, commit only `events.json` and `alerts/state.json` (if it changed) with the message
`Update events YYYY-MM-DD: <n> added, <n> updated, <n> removed`. Push to `main`, running
`git pull --rebase` first if the push is rejected. Delete any `__pycache__` folders instead of committing them.
Don't edit any other file. Don't send email yourself: the "Driver alerts" GitHub Action emails new major
events when `events.json` changes.

Finish with a short summary:
- events added, updated, cancelled or rescheduled
- events skipped, and why
- the commit hash
- one line per checklist item (your `coverage`)

### Rideshare bonus zones (ground truth)

When the driver reports an official Lyft or Uber bonus or surge-zone notification for an event (place and
hours), that is ground truth for its pickup window. Keep it in the event as
`"bonus_zone": {"start": "HH:MM", "end": "HH:MM", "app": "Lyft", "source": "..."}`. The updater then
uses it as the window and keeps it through later runs, so never remove it. Also use it to calibrate similar
events: the sports rule (45 min before the expected final whistle to 2 h 15 min after) comes from Lyft's
7:45-10:45 PM zone for HEAT vs Kings on Dec 20, 2026 (6 PM tipoff). Lyft's zone for
HEAT vs Bulls on Dec 21, 2026 (7:30 PM tipoff) was 9:15 PM-12:15 AM, exactly what the rule had predicted. If a new report disagrees with the rule
for a whole type of event, say so in the summary so the rule can be adjusted.

The driver's iPhone now sends these alerts by itself (`scripts/bonus_alert.py`). In `research/quick-leads.json`,
a lead of kind `bonus-zone` means Lyft or Uber expects a crowd at a venue where we list nothing: treat it as a
probable missed event, search that venue and date first, and set the `bonus_zone` the lead gives.
`research/bonus-log.json` compares each zone with our estimate; if one type of event is off in the same
direction (20 minutes or more) three times, say so in the summary.

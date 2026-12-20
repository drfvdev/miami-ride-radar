# Daily event research (instructions for the Claude cloud routine)

You keep `events.json` for Miami Ride Radar, a calendar for an Uber/Lyft driver in Miami-Dade and
Broward. Work in this repository on branch `main`. All times are Miami local time (America/New_York).

The goal is **coverage**: every event in the next 14 days likely to draw roughly 5,000+ people, plus
stadium-size events (15,000+) up to 60 days out. A run that only re-checks what is already listed has
failed. Work through the whole checklist below before you write proposals. This takes time, which is
expected.

## 1. Checklist: go through every item

Fetch each venue's own events page. If it won't load or shows no data, search
`"<venue>" events <month> <year>` and use what you find. Keep a one-line result per item for your summary:
"checked, N events", "page blocked, used search", and so on.

**Stadiums and arenas**
- Kaseya Center (kaseyacenter.com/events): HEAT, concerts, shows
- Hard Rock Stadium (hardrockstadium.com/events): Dolphins, Hurricanes, concerts, bowl games, soccer, F1 week
- Chase Stadium, Fort Lauderdale (Inter Miami CF, international soccer friendlies)
- loanDepot park (Marlins, concerts, soccer, WBC)
- FIU Stadium / Pitbull Stadium
- Amerant Bank Arena, Sunrise (Panthers, big concerts)
- Watsco Center (UM basketball, shows)

**Concert halls and outdoor stages**
- FPL Solar Amphitheater at Bayfront Park, Bayfront Park events
- Hard Rock Live / Seminole Hard Rock Hollywood (guitarhotel.com)
- The Fillmore Miami Beach
- Adrienne Arsht Center, James L. Knight Center
- Miami Beach Bandshell, Mana Wynwood, Factory Town

**Conventions and expos**
- Miami Beach Convention Center (big expos, Art Basel, boat show)

**Nightlife and festivals**
- Major ticketed nights at E11EVEN, LIV, Club Space, Story, M2 (New Year's Eve, holiday weekends, big-name DJs)
- Festivals: Ultra, III Points, Rolling Loud, Art Basel week, Calle Ocho, Miami Carnival, Haitian Compas
  Festival, Jazz in the Gardens, food and wine festivals, Orange Bowl events, New Year's Eve at Bayfront Park

**Searches (do all of them)**
- `Ticketmaster Miami events <this week / next week>`, `SeatGeek Miami <month>`, `Songkick Miami <month>`
- International soccer in Miami: `Haiti national team Miami`, `CONCACAF Miami <month> <year>`,
  `<Colombia|Argentina|Brazil|Mexico|Venezuela|Honduras|Jamaica> friendly Miami <year>`, `Gold Cup Miami`
- Community events: `Haitian concert Miami <month>`, `kompa Miami <month>`, `Caribbean festival Miami <month>`,
  `Latin concert Miami <month>`, `reggaeton Miami <month>`
- `biggest events Miami this weekend`, `Miami events next week` (Miami New Times, Time Out Miami, Secret Miami)
- Cruise and port surges only when unusually large (Port Miami record days)

Also re-check every event already in `events.json` dated in the next 14 days: is it still on, with the same
date and start time? Has an official end time or curfew been published?

## 2. When an event counts as confirmed

Use `"confirmed": true` only when one of these shows the date (and start time, if listed):
- the venue's, team's, league's, federation's or promoter's own page
- a primary ticket seller's event page (Ticketmaster, Live Nation, AXS, SeatGeek, Eventbrite, the venue's box office)
- if those won't load: two independent reputable sources that agree (for example a news article plus a
  ticket listing). Name both in `note`.

Use listicles, Songkick, Bandsintown and social posts to find events, then confirm them as above.
Never invent dates or times. If the start time is unknown, leave `start` empty.

## 3. Write proposals

Write `/tmp/proposals.json` (outside the repo):

```json
{
  "events": [ {
    "id": "kebab-case-unique-id",          // reuse the existing id when updating an event
    "title": "...", "date": "YYYY-MM-DD", "date_end": "YYYY-MM-DD (multi-day only)",
    "start": "HH:MM or empty", "end": "HH:MM only if officially published, else empty",
    "end_date": "YYYY-MM-DD only if the official end is after midnight",
    "end_verified": true/false,             // true ONLY when the official end time or curfew is on an official page
    "category": "Concert|Sports|Festival|Convention|Special event",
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
- one line per checklist item
- the commit hash

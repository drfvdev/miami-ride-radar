# Mac morning social-leads job (instructions)

A Claude Code desktop scheduled task on the owner's Mac follows this file. It is scheduled **every hour
from 6:30 AM to 10:30 PM**, so if the Mac is asleep or the app is closed at 6:30, the first run after it
wakes does the work; every later run that day exits at step 1. The 8 AM cloud research run reads
`research/social-leads.json` when it is from today.

Repository: `/Users/fleuryvolcy/Documents/Miami Ride Radar/miami-ride-radar` (branch `main`). Times are
Miami time (America/New_York).

## Rules
- **Read only.** Never post, reply, like, repost, vote, follow, message or change a setting on X, Reddit
  or any site. Draft Reddit questions live in the alert email; the owner posts them by hand.
- Use Claude in Chrome for X (the owner is signed in there). Load the Chrome tools in one ToolSearch call.
  Open your own tabs and close **every** tab you opened before finishing, even after an error.
- Claude in Chrome is not allowed on reddit.com: don't try. Cover Reddit with WebSearch `site:reddit.com`.
- Refuse cookie pop-ups, never allow notifications, and skip a site that asks for a password, code or
  CAPTCHA (note it under `problems`).
- Commit only `research/social-leads.json`, plus `events.json` and `alerts/state.json` in step 7.
- Never stash, reset or switch branches.

## Steps
1. `cd` into the repo and `git pull -q --rebase origin main`. If `research/social-leads.json` exists and
   its `generated_at` date is today, stop: today's work is done.
2. **X** (Chrome): open `https://x.com/search?q=<url-encoded query>&f=live` for each query, wait about 4 s,
   read the page text. DATE1 = yesterday (YYYY-MM-DD).
   - `Miami party tonight` (also with `&f=top`)
   - `Miami this weekend event` (also with `&f=top`)
   - `Miami launch party`
   - `Miami takeover pop-up`
   - `(Kaseya OR "Hard Rock Stadium" OR "Chase Stadium" OR loanDepot OR "Mana Wynwood" OR Bayfront OR "Hard Rock Live") tonight`
   - `Miami traffic (concert OR game OR festival) since:DATE1`
   - `(uber OR lyft OR rideshare) Miami (surge OR pickup) since:DATE1`
   - `(Haiti OR konpa OR kompa) Miami (concert OR match)`
   Then, if they load in Chrome, read the Miami listings on posh.vip, dice.fm, ra.co/events/us/miami and
   shotgun.live for the next 14 days (big or buzzy parties only). Skip any site that doesn't load.
   **End times for tonight and tomorrow.** For each event in `events.json` dated today or tomorrow with
   `end_verified` false (sports excluded), look for a flyer or post giving that night's hours:
   - X: `"<event or headliner>" Miami (until OR "5AM" OR "set times")`
   - the venue's or promoter's own Instagram page, then its Facebook page or event, in Chrome. Read only
     what loads; if the site asks to sign in, skip it and note it under `problems`.
   Save each find as a lead of kind `end-time`: quote the hours exactly as posted and say in `what`
   whether the account is the venue's or promoter's own.
3. **Reddit** (WebSearch, standard; Claude in Chrome is blocked on reddit.com, so never open it there or
   try to get around that block):
   - `site:reddit.com r/Miami this weekend events`
   - `site:reddit.com Miami event tonight OR this weekend`
   - `site:reddit.com (r/MiamiBeach OR r/SouthFlorida OR r/FortLauderdale) event this weekend`
   - `site:reddit.com (r/uberdrivers OR r/lyftdrivers) Miami event surge`
   - `site:reddit.com Miami traffic after concert OR game`
4. Keep only Miami-Dade or Broward leads that are:
   - `upcoming`: an event in the next 14 days that could draw a big crowd (about 5,000+), or a brand or
     pop-culture moment with real buzz (game, movie or album launch party, celebrity-hosted party, brand
     takeover, fan fest); or
   - `end-time`: hours posted for a listed event (see step 2); or
   - `exit-report`: a post from the last 3 days saying when a specific event actually let out, or how
     long traffic or pickups lasted afterward.
   Skip spam, crypto promos, resellers and anything vague. Copy what the post says; never invent.
5. Write `research/social-leads.json` (overwrite):
   ```json
   {
     "generated_at": "2026-12-20T06:41:00-05:00",
     "generated_by": "Mac social-leads task",
     "sources_checked": {"x": 10, "reddit": 5},
     "problems": [],
     "leads": [
       {"kind": "upcoming", "title": "...", "date": "YYYY-MM-DD or empty", "venue": "... or empty",
        "what": "one sentence: what the post says", "urls": ["https://..."], "seen_on": "x"}
     ]
   }
   ```
   An empty `leads` list is fine: still write the file so the cloud run knows the Mac checked.
   Check it parses: `python3 -c "import json;json.load(open('research/social-leads.json'))"`.
6. Commit and push it:
   `git add research/social-leads.json && git commit -q -m "Social leads YYYY-MM-DD: <n> leads"`, then
   `git pull -q --rebase origin main && git -c credential.helper= -c "credential.helper=!/opt/homebrew/bin/gh auth git-credential" push -q origin main`
7. **Late run (it is now 7:45 AM or later):** today's cloud run has probably started without your
   leads, so list them yourself so they reach the site today:
   - For each `upcoming` lead, confirm it by the rules in `scripts/RESEARCH.md` section 2 (open the
     official or primary ticket page with WebFetch or WebSearch). Skip anything you can't confirm, and
     anything already in `events.json`.
   - Write `/tmp/social-proposals.json` in the RESEARCH.md section 3 format with only the confirmed
     events, and a `coverage` with the three keys `social-leads`, `social-reddit` and `social-x`, each
     naming what you checked (for example `"read research/social-leads.json: 4 leads, 1 confirmed"`,
     `"x.com searches: 3 leads"`, `"searched \"site:reddit.com Miami tonight\": 1 lead"`).
   - Run `python3 scripts/update_events.py /tmp/social-proposals.json --social-only` and
     `python3 -m unittest discover -s tests`. If tests pass and `events.json` changed, commit `events.json`
     (and `alerts/state.json` if changed) as `Update events YYYY-MM-DD (social leads): <n> added`, then
     pull and push as in step 6. The "Driver alerts" GitHub Action emails any new major event.
8. Close every Chrome tab you opened. Finish with two lines: leads found, events added, problems.

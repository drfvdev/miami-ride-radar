#!/usr/bin/env python3
"""Quick check: a no-AI update from official sources, run every 15 minutes by GitHub Actions.

Usage:
  python3 scripts/quick_check.py [--dry-run] [--status FILE]

Sources (all official, parsed from structured data):
  - league schedule feeds (scripts/league_schedules.py): local home games, start-time changes,
    postponements
  - kaseyacenter.com/events (schema.org Event data)
  - Live Nation venue pages for Kaseya Center and Hard Rock Live (schema.org Event data)
  - dice.fm/browse/miami: official door and end times for club nights already listed (Factory Town,
    Club Space, M2); DICE is their ticket seller. It never adds events.
  - amerantbankarena.com/events: no show times there, so new events only become leads

What it does:
  - adds new events at these venues in the next 14 days, fills or corrects start times, and
    cancels listings the official page marks cancelled or the league marks postponed, all through
    update_events.merge (so every normal rule applies)
  - writes anything ambiguous to research/quick-leads.json for the next AI research run
  - writes a status file with checked_at (the time of this check) and a line per source

Exit code 0 even when a source fails (that source is reported in the status file).
"""
import argparse
import gzip
import json
import re
import sys
import urllib.request
from datetime import date, datetime, timedelta
from html import unescape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import league_schedules as ls  # noqa: E402
import update_events as up  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LEADS = ROOT / "research" / "quick-leads.json"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36")
DAYS_AHEAD = 14

# Venue pages with schema.org Event data: (name, url, venue, area, address, priority)
LD_PAGES = [
    ("kaseyacenter.com", "https://www.kaseyacenter.com/events",
     "Kaseya Center", "Downtown", "601 Biscayne Blvd, Miami, FL 33132", "High"),
    ("livenation kaseya", "https://www.livenation.com/venue/KovZpZAJtFaA/kaseya-center-events",
     "Kaseya Center", "Downtown", "601 Biscayne Blvd, Miami, FL 33132", "High"),
    ("livenation hard rock live", "https://www.livenation.com/venue/KovZpZA6AEaA/hard-rock-live-events",
     "Hard Rock Live", "Hollywood", "1 Seminole Way, Hollywood, FL 33314", "Medium"),
]
DICE = "https://dice.fm/browse/miami"
AMERANT = "https://www.amerantbankarena.com/events"

# Listings that are not shows: games (the league feeds cover them), parking, tours, add-ons
NOT_A_SHOW = re.compile(r"\bvs\.?\b|\bheat\b|panthers|parking|suite|all-access|arena tour|add-on|premium|"
                        r"package|\bvip\b|cooler bag|giveaway|movie night|gift card|membership", re.I)


def fetch(url, ua=UA):
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Language": "en-US",
                                               "Accept-Encoding": "gzip", "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=25) as r:
        body = r.read()
        if r.headers.get("Content-Encoding") == "gzip" or body[:2] == b"\x1f\x8b":
            body = gzip.decompress(body)
        return body.decode("utf-8", "ignore")


def ld_events(html):
    """All schema.org *Event objects in a page's JSON-LD blocks."""
    out = []
    for block in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', html, re.S):
        try:
            data = json.loads(block, strict=False)
        except ValueError:
            continue
        stack = [data]
        while stack:
            x = stack.pop()
            if isinstance(x, list):
                stack.extend(x)
            elif isinstance(x, dict):
                if str(x.get("@type", "")).endswith("Event") and x.get("startDate"):
                    out.append(x)
                else:
                    stack.extend(v for v in x.values() if isinstance(v, (list, dict)))
    return out


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:50].strip("-")


def tokens(s):
    return {w for w in re.findall(r"[a-z0-9]+", s.lower()) if len(w) > 2} - {"the", "and", "tour", "presents", "with", "live"}


def nice_title(name):
    name = unescape(name).strip()
    return name.title() if name.isupper() else name


def find_existing(events, venue, day, title=None, sports=False):
    """The listing at this venue on this day (best title match when there are several)."""
    same = [e for e in events if e["date"] == day and up.norm(e["venue"]) == up.norm(venue)
            and (e.get("category") == "Sports") == sports]
    if len(same) <= 1 or title is None:
        return same[0] if same else None
    want = tokens(title)
    best = max(same, key=lambda e: len(want & tokens(e["title"])))
    return best if want & tokens(best["title"]) else None


def check_ld_page(name, url, venue, area, address, priority, events, first, last, props, cancels, leads):
    found = 0
    items = ld_events(fetch(url))
    if not items:
        raise RuntimeError("page had no event data (blocked or changed layout)")
    for x in items:
        title = nice_title(x.get("name", ""))
        if not title or NOT_A_SHOW.search(title):
            continue
        start_raw = str(x["startDate"])
        try:
            when = datetime.fromisoformat(start_raw)
        except ValueError:
            continue
        day = when.date() if when.tzinfo is None else when.astimezone(up.TZ).date()
        if not first <= day <= last:
            continue
        found += 1
        start = when.astimezone(up.TZ).strftime("%H:%M") if "T" in start_raw and when.tzinfo else (
            when.strftime("%H:%M") if "T" in start_raw else "")
        status = str(x.get("eventStatus", "")).rsplit("/", 1)[-1]
        source = x.get("url") or url
        old = find_existing(events, venue, day.isoformat(), title)
        if status == "EventCancelled":
            if old:
                cancels.append({"id": old["id"], "source": source, "reason": f"marked cancelled on {name}"})
            continue
        if status in ("EventPostponed", "EventRescheduled", "EventMovedOnline"):
            leads.append({"kind": "status", "title": title, "date": day.isoformat(), "venue": venue,
                          "what": f"{name} marks it {status}", "urls": [source]})
            continue
        if old:
            if start and old.get("start") != start:
                props.append(dict(old, start=start, source=old.get("source") or source, confirmed=True,
                                  note=(old.get("note") or "") if old.get("start") else
                                  (old.get("note") or f"Start time from {name}.")))
            continue
        props.append({
            "id": f"{slug(title)}-{day.isoformat()}", "title": title, "date": day.isoformat(),
            "start": start, "end": "", "end_verified": False, "category": "Concert", "area": area,
            "venue": venue, "address": address, "priority": priority, "window": "",
            "window_type": "rough planning estimate",
            "note": f"Found by the quick check on {name}.", "source": source, "confirmed": True})
    return f"ok: {found} shows in the next {DAYS_AHEAD} days"


def dice_events(html):
    """Events in the page data of a DICE listing page."""
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    events = json.loads(m.group(1))["props"]["pageProps"].get("events") if m else None
    if not events:
        raise RuntimeError("page had no event data (blocked or changed layout)")
    return events


def check_dice(events, first, last, props):
    """Fill official end times (and missing start times) of listed club nights from DICE."""
    found = 0
    for x in dice_events(fetch(DICE, ua="event-hours-check/1.0")):
        try:
            start, end = (datetime.fromisoformat(x["dates"][k]).astimezone(up.TZ)
                          for k in ("event_start_date", "event_end_date"))
            venue = re.sub(r"\s+Miami$", "", x["venues"][0]["name"].strip())
        except (KeyError, IndexError, TypeError, ValueError):
            continue
        # last night's party may still be running; a night over 16 hours long is a typo or a multi-day pass, not a closing time
        if not (first - timedelta(days=1) <= start.date() <= last and timedelta(hours=1) <= end - start <= timedelta(hours=16)):
            continue
        old = find_existing(events, venue, start.date().isoformat(), x.get("name", ""))
        if not old or old.get("category") not in ("Nightlife", "Special event", "Festival"):
            continue
        found += 1
        end_hhmm = end.strftime("%H:%M")
        # a confirmed end stays, unless it came from DICE and DICE has changed it
        if old.get("end_verified") and (old["end"] == end_hhmm or "per DICE" not in old.get("note", "")):
            continue
        note = re.sub(r"\s*Ends [\d:]+ [AP]M per DICE\.", "", old.get("note") or "").strip()
        new = dict(old, start=old.get("start") or start.strftime("%H:%M"), end=end_hhmm, end_verified=True,
                   note=f"{note} Ends {end.strftime('%I:%M %p').lstrip('0')} per DICE.".strip(), confirmed=True)
        if end.date() != start.date():
            new["end_date"] = end.date().isoformat()
        props.append(new)
    return f"ok: {found} listed club nights matched"


def check_amerant(events, first, last, leads):
    html = fetch(AMERANT)
    if 'class="eventItem' not in html:
        raise RuntimeError("page had no event cards (blocked or changed layout)")
    found = 0
    for card in re.split(r'<div class="eventItem', html)[1:]:
        m = re.search(r'm-date__month">\s*([A-Za-z]+)\s*</span><span class="m-date__day">\s*(\d+)', card)
        t = re.search(r'<h3 class="title[^"]*">\s*<a href="([^"]+)"[^>]*>([^<]+)</a>', card)
        if not (m and t):
            continue
        title = nice_title(t.group(2))
        if NOT_A_SHOW.search(title) or "florida_panthers" in card[:200]:
            continue
        for year in (first.year, first.year + 1):
            try:
                day = datetime.strptime(f"{m.group(1)} {m.group(2)} {year}", "%B %d %Y").date()
            except ValueError:
                day = None
            if day and first <= day <= last:
                break
        else:
            continue
        found += 1
        if not find_existing(events, "Amerant Bank Arena", day.isoformat(), title):
            leads.append({"kind": "upcoming", "title": title, "date": day.isoformat(),
                          "venue": "Amerant Bank Arena",
                          "what": "Listed on amerantbankarena.com (no start time there); confirm and add.",
                          "urls": [t.group(1)]})
    return f"ok: {found} non-hockey events in the next {DAYS_AHEAD} days"


def check_leagues(events, first, last, props, cancels):
    found, errors = 0, []
    for path, team, priority, source in ls.TEAMS:
        try:
            games = ls.games(ls.fetch(path), team, priority, source, first, last, keep_postponed=True)
        except Exception as exc:  # one broken feed must not stop the rest
            errors.append(f"{team}: {exc}")
            continue
        for g in games:
            found += 1
            old = find_existing(events, g["venue"], g["date"], sports=True)
            if g.pop("_status", None):
                if old:
                    cancels.append({"id": old["id"], "source": source,
                                    "reason": "postponed or cancelled (league schedule feed)"})
                continue
            if old:
                if g["start"] and old.get("start") != g["start"]:
                    props.append(dict(old, start=g["start"], confirmed=True))
                continue
            props.append(g)
    return (f"ok: {found} home games" if not errors else f"partial: {found} games; " + "; ".join(errors))


def save_leads(new_leads, today):
    data = json.loads(LEADS.read_text()) if LEADS.exists() else {"leads": []}
    keep = [x for x in data.get("leads", []) if (x.get("date") or "9999") >= today.isoformat()]
    known = {(x["title"], x.get("date"), x.get("venue")) for x in keep}
    added = 0
    for x in new_leads:
        key = (x["title"], x.get("date"), x.get("venue"))
        if key not in known:
            keep.append(dict(x, first_seen=datetime.now(up.TZ).isoformat(timespec="minutes")))
            known.add(key)
            added += 1
    out = {"about": "Leads from the 15-minute quick check that need an AI research run to confirm.",
           "leads": sorted(keep, key=lambda x: (x.get("date") or "", x["title"]))}
    if out != data:
        LEADS.parent.mkdir(exist_ok=True)
        LEADS.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    return added


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--status", default=str(ROOT / "status.json"))
    a = ap.parse_args(argv)
    now = datetime.now(up.TZ)
    today = up.service_day(now)
    first, last = today, today + timedelta(days=DAYS_AHEAD)
    feed = json.loads(up.EVENTS.read_text())
    events = feed["events"]
    props, cancels, leads, sources = [], [], [], {}

    for name, fn in [("league feeds", lambda: check_leagues(events, first, last, props, cancels)),
                     *[(n, (lambda args=(n, u, v, ar, ad, pr): check_ld_page(*args, events, first, last,
                                                                              props, cancels, leads)))
                       for n, u, v, ar, ad, pr in LD_PAGES],
                     ("dice.fm", lambda: check_dice(events, first, last, props)),
                     ("amerantbankarena.com", lambda: check_amerant(events, first, last, leads))]:
        try:
            sources[name] = fn()
        except Exception as exc:
            sources[name] = f"error: {type(exc).__name__}: {exc}"[:200]

    out, notices, log = up.merge(feed, {"events": props, "cancellations": cancels}, today, now)
    changed = [l for l in log if not l.startswith(("skipped duplicate", "window recomputed"))]
    events_changed = out["events"] != feed["events"]
    summary = []
    for word, label in [("added:", "added"), ("updated:", "time change"), ("start time filled", "time filled"),
                        ("cancelled:", "cancelled"), ("dropped past", "past dropped")]:
        n = sum(1 for l in changed if l.startswith(word))
        if n:
            summary.append(f"{n} {label}" + ("s" if n > 1 and label not in ("past dropped",) else ""))
    print("\n".join(changed) or "no changes")
    for k, v in sources.items():
        print(f"  {k}: {v}")

    new_leads = 0
    leads_before = LEADS.read_text() if LEADS.exists() else ""
    if not a.dry_run:
        if events_changed:
            up.EVENTS.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
            if notices:
                state = up.load_state()
                state["pending_notices"].extend(notices)
                up.STATE.write_text(json.dumps(state, indent=2) + "\n")
        new_leads = save_leads(leads, today)
    if new_leads:
        summary.append(f"{new_leads} lead" + ("s" if new_leads > 1 else ""))
    elif not a.dry_run and not summary and LEADS.exists() and leads_before != LEADS.read_text():
        summary.append("old leads cleared")
    status = {
        "checked_at": now.isoformat(timespec="seconds"),
        "ok": not any(v.startswith("error") for v in sources.values()),
        "sources": sources,
        "changes": ", ".join(summary) or "no changes",
        "events_changed": events_changed,
    }
    Path(a.status).write_text(json.dumps(status, indent=2) + "\n")
    print("SUMMARY: " + status["changes"])
    return 0


if __name__ == "__main__":
    sys.exit(main())

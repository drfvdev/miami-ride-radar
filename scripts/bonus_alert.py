#!/usr/bin/env python3
"""Turn a Lyft/Uber driver bonus notification into the pickup window of the matching event.

Usage (GitHub Actions, .github/workflows/bonus-alert.yml): python3 scripts/bonus_alert.py [--dry-run]
Reads inputs.text and inputs.app from the workflow_dispatch event file (GITHUB_EVENT_PATH).

The repo and its logs are public, so the raw notification text is never printed or saved: only the
venue, hours and dollar amount read from it. Results:
  saved     the event got a bonus_zone (update_events.py keeps it) and research/bonus-log.json a line
            comparing the zone with our own estimate
  no event  a known venue but no matching listing: a lead for the next research run
  unread    could not be read: exit code 3, and the workflow emails the text to the owner only
"""
import argparse
import json
import os
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quick_check as qc  # noqa: E402
import update_events as up  # noqa: E402

LOG = up.ROOT / "research" / "bonus-log.json"
UNREAD = 3
# How a venue may be named in an alert -> the name used in events.json
VENUES = [
    (r"kaseya", "Kaseya Center"), (r"hard rock stadium", "Hard Rock Stadium"),
    (r"hard rock live|seminole hard rock|guitar hotel", "Hard Rock Live"),
    (r"amerant", "Amerant Bank Arena"), (r"loan\s?depot", "loanDepot park"),
    (r"chase stadium", "Chase Stadium"), (r"nu stadium|miami freedom park", "Nu Stadium"),
    (r"bayfront", "Bayfront Park"), (r"fillmore", "Fillmore Miami Beach"),
    (r"factory town", "Factory Town"), (r"club space", "Club Space"), (r"e11even|11even", "E11EVEN Miami"),
    (r"watsco", "Watsco Center"), (r"convention cent", "Miami Beach Convention Center"),
    (r"arsht", "Adrienne Arsht Center"), (r"fontainebleau|\bliv\b", "LIV"),
]
TIME = r"(\d{1,2})(?::(\d{2}))?\s*([AP])\.?M\b\.?"
DAY = r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b"
MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()


def nearest_date(month, day, today):
    """The date with this month and day closest to today (alerts carry no year)."""
    out = []
    for year in (today.year - 1, today.year, today.year + 1):
        try:
            out.append(date(year, MONTHS.index(month.lower()[:3]) + 1, int(day)))
        except ValueError:
            pass
    return min(out, key=lambda d: abs((d - today).days)) if out else None


def parse(text, today):
    """{'venue', 'date' (earnings day), 'start', 'end', 'amount'} or None if anything is unclear."""
    text = re.sub(r"\s+", " ", text or "")
    # "9-11 PM" -> "9 PM-11 PM"
    text = re.sub(r"\b(\d{1,2}(?::\d{2})?)\s*(-|–|to)\s*(\d{1,2}(?::\d{2})?\s*([AP]M))\b", r"\1 \4\2\3", text, flags=re.I)
    venues = {name for pat, name in VENUES if re.search(pat, text, re.I)}
    times = list(re.finditer(TIME, text, re.I))
    if len(venues) != 1 or len(times) != 2:
        return None
    clock = []
    for m in times:
        h, mi = int(m.group(1)), int(m.group(2) or 0)
        if not 1 <= h <= 12 or mi > 59:
            return None
        clock.append((h % 12 + (12 if m.group(3).upper() == "P" else 0)) * 60 + mi)
    a, b = clock
    length = (b - a) % 1440
    if not 0 < length <= 8 * 60:
        return None
    # a date right after a time belongs to that time
    named = []
    for m in times:
        d = re.match(r"[\s,]*(?:on\s+)?" + DAY, text[m.end():], re.I)
        named.append(nearest_date(d.group(1), d.group(2), today) if d else None)
    if named[0]:
        begins = named[0]
    elif named[1]:
        begins = named[1] if b > a else named[1] - timedelta(days=1)
    else:
        loose = re.search(DAY, text, re.I)
        if loose:
            begins = nearest_date(loose.group(1), loose.group(2), today)
        else:
            begins = today + timedelta(days=1 if re.search(r"\btomorrow\b", text, re.I) else 0)
            if a < up.DAY_ROLLOVER_HOURS * 60:
                begins += timedelta(days=1)
    if begins is None:
        return None
    if a < up.DAY_ROLLOVER_HOURS * 60:  # a zone opening at 1 AM belongs to the night before
        begins -= timedelta(days=1)
    if not -1 <= (begins - today).days <= 14:
        return None
    money = re.search(r"\$(\d+(?:\.\d{2})?)", text)
    return {"venue": venues.pop(), "date": begins.isoformat(), "start": up.hhmm_of(a), "end": up.hhmm_of(b),
            "amount": "$" + money.group(1) if money else ""}


def which_app(given, text):
    """The phone sends app=auto; tell the app from the wording when possible."""
    both = f"{given} {text}".lower()
    if "uber" in both:
        return "Uber"
    if "lyft" in both or "pickup within the zone" in both:
        return "Lyft"
    return "Lyft or Uber"


def span(start, end):
    """Minutes since the earnings day's midnight, so times after midnight sort last."""
    a, b = up.mins(start), up.mins(end)
    a += 1440 if a < up.DAY_ROLLOVER_HOURS * 60 else 0
    while b <= a:
        b += 1440
    return a, b


def estimate(e):
    """Our own window for the event, ignoring any bonus zone already saved on it."""
    w = up.pickup_window(e)
    if w:
        return w[0], w[1]
    if e.get("window_start") and e.get("window_end") and not e.get("bonus_zone"):
        return e["window_start"], e["window_end"]
    return None


def find_event(events, zone):
    """The listing at that venue and day whose estimated exit overlaps the zone the most."""
    za, zb = span(zone["start"], zone["end"])
    best, best_overlap = None, 0
    for e in events:
        if e["date"] != zone["date"] or not re.search(
                rf"\b{re.escape(zone['venue'])}\b", e["venue"], re.I):
            continue
        est = estimate(e)
        if not est:
            continue
        a, b = span(*est)
        overlap = min(b, zb) - max(a, za)
        if overlap > best_overlap:
            best, best_overlap = e, overlap
    return best


def apply(feed, log, zone, app, now):
    """Update feed and log in place. Returns (result, event or None)."""
    e = find_event(feed["events"], zone)
    if e is None:
        return "no event", None
    old = e.get("bonus_zone") or {}
    key = (e["id"], app, zone["start"], zone["end"])
    if key in {(x["event"], x["app"], x["start"], x["end"]) for x in log["zones"]} and \
            (old.get("start"), old.get("end")) == (zone["start"], zone["end"]):
        return "already saved", e
    est = estimate(e)
    row = {"event": e["id"], "date": zone["date"], "venue": zone["venue"], "category": e.get("category", ""),
           "app": app, "amount": zone["amount"], "event_start": e.get("start", ""),
           "start": zone["start"], "end": zone["end"]}
    if est:
        (a, b), (za, zb) = span(*est), span(zone["start"], zone["end"])
        row.update(our_start=est[0], our_end=est[1], start_off_min=za - a, end_off_min=zb - b)
    log["zones"].append(row)
    if (old.get("start"), old.get("end")) != (zone["start"], zone["end"]):
        e["bonus_zone"] = {"start": zone["start"], "end": zone["end"], "app": app,
                           "source": f"{app} driver bonus notification, sent from the driver's iPhone: "
                                     f"{zone['amount'] + ' per pickup, ' if zone['amount'] else ''}"
                                     f"{zone['venue']} zone {up.clock_text(*span(zone['start'], zone['end']))}"}
        up.apply_window(e)
        feed["updated_at"] = now.isoformat(timespec="seconds")
    return "saved", e


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    inputs = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text()).get("inputs") or {}
    app = which_app(str(inputs.get("app", "")), str(inputs.get("text", "")))
    now = datetime.now(up.TZ)
    today = up.service_day(now)
    zone = parse(str(inputs.get("text", ""))[:2000], today)
    if zone is None:
        print("unread: no single known venue with a start and end time (text not shown, this log is public)")
        return UNREAD
    print(f"{app} zone: {zone['venue']} {zone['date']} {zone['start']}-{zone['end']}")
    feed = json.loads(up.EVENTS.read_text())
    log = json.loads(LOG.read_text())
    result, e = apply(feed, log, zone, app, now)
    print(f"result: {result}" + (f" ({e['id']}, window {e['window']})" if e else ""))
    if a.dry_run:
        return 0
    if result == "saved":
        up.EVENTS.write_text(json.dumps(feed, indent=2, ensure_ascii=False) + "\n")
        LOG.write_text(json.dumps(log, indent=2, ensure_ascii=False) + "\n")
    elif result == "no event":
        hours = up.clock_text(*span(zone["start"], zone["end"]))
        qc.save_leads([{"kind": "bonus-zone", "title": f"{app} bonus zone at {zone['venue']}, {hours}",
                        "date": zone["date"], "venue": zone["venue"],
                        "what": f"{app} pays a bonus there {hours}, but no listed event lets out then. Find the "
                                f"event, add it, and set its bonus_zone to {zone['start']}-{zone['end']}.",
                        "urls": []}], today)
    return 0


if __name__ == "__main__":
    sys.exit(main())

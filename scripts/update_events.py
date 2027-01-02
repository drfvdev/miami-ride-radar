#!/usr/bin/env python3
"""Merge researched event proposals into events.json safely.

Usage:
  python3 scripts/update_events.py proposals.json [--today YYYY-MM-DD] [--dry-run]

proposals.json:
  {
    "coverage": { "<checklist key>": "what was found", ... },   # every key in CHECKLIST
    "events": [ { ...event fields..., "confirmed": true } ],
    "cancellations": [ { "id": "...", "source": "https://...", "reason": "..." } ]
  }

Rules
- Only proposals with "confirmed": true (found on an official / primary source) are used.
- An existing listing is never removed just because research did not find it again.
- A verified official end time is never replaced by an unverified one.
- "end" is only kept when "end_verified" is true; pickup windows stay labeled as
  estimates ("estimate" or "unverified" must appear in window_type).
- Events are deduplicated by id, by same title + date + venue, and for sports by same
  date + venue (one game per venue per day); a duplicate can still fill a missing start time.
- The proposals must report a result for every research checklist item (CHECKLIST), or
  nothing is written. This stops a run from quietly skipping venues.
- Date changes on an existing id are recorded as reschedules; cancellations remove the
  listing. Both are queued in alerts/state.json so the next alert email reports them.
- Past events are dropped and updated_at is always set.
- Pickup windows for concerts, sports and closing-time events are computed here
  (pickup_window) from the official end or an estimated end, so they cover the crowd
  actually leaving instead of the scheduled finish.
- Club nights and parties without a confirmed closing time never show hours: their window
  reads "End time not confirmed" (unknown_end), whatever window was proposed.
"""
import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
EVENTS = ROOT / "events.json"
STATE = ROOT / "alerts" / "state.json"
TZ = ZoneInfo("America/New_York")

REQUIRED = ["id", "title", "date", "category", "area", "venue", "address", "priority", "source"]

# Every research run must say what it found for each of these (see scripts/RESEARCH.md)
CHECKLIST = [
    "league-feeds", "kaseya-center", "hard-rock-stadium", "chase-stadium", "loandepot-park",
    "fiu-stadium", "amerant-bank-arena", "watsco-center", "bayfront-park", "hard-rock-live",
    "fillmore", "arsht-center", "knight-center", "miami-beach-bandshell", "mana-wynwood",
    "convention-center", "nightlife", "festivals", "ticketmaster", "seatgeek", "songkick",
    "soccer-haiti", "soccer-concacaf", "soccer-latin-friendlies", "community-haitian",
    "community-caribbean", "community-latin", "weekend-guides", "trending-activations", "nightlife-weekly",
    "eventbrite", "posh", "dice", "resident-advisor", "shotgun", "tixr",
    "social-leads", "social-reddit", "social-x", "existing-events",
]
FIELDS = ["id", "title", "date", "date_end", "start", "end", "end_date", "end_verified",
          "category", "area", "venue", "address", "priority", "window", "window_start",
          "window_end", "window_type", "note", "source"]
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")


def last_day(e):
    return max(e.get("date_end") or e["date"], e.get("end_date") or e["date"], e["date"])


def window_end_day(e):
    """The earnings day (4 AM to 4 AM) in which the event's pickup window ends, as YYYY-MM-DD.

    The site keeps an event listed (crossed out) through that whole earnings day, so the
    updater must not drop it before then. Club Space dated Sat with a 7-11 AM window ends on
    Sunday's earnings day, so it stays until Monday 4 AM. Events without window times fall
    back to their last calendar day.
    """
    day = last_day(e)
    ws, we = e.get("window_start"), e.get("window_end")
    if not (ws and we):
        # a club night with no known end runs into the next morning
        return (date.fromisoformat(day) + timedelta(days=1)).isoformat() if unknown_end(e) else day
    start = e.get("start") or ""
    next_morning = we <= ws or (start and ws < start) or (not start and ws < "05:00")
    end = datetime.combine(date.fromisoformat(day) + timedelta(days=1 if next_morning else 0),
                           datetime.strptime(we, "%H:%M").time())
    return (end - timedelta(hours=DAY_ROLLOVER_HOURS)).date().isoformat()


# ---------- pickup windows ----------
# Estimated length of a game by sport (start to final whistle), in minutes
SPORT_LENGTH = [
    (r"heat|nba|basketball", 150),
    (r"dolphins|nfl", 195),
    (r"hurricanes|cfp|bowl|ncaa|college football|fiu", 210),
    (r"inter miami|soccer|futbol|fútbol|friendly|concacaf|gold cup|copa|fifa|mls|national team|\bfc\b|\bcf\b", 115),
    (r"marlins|mlb|baseball", 180),
    (r"panthers|nhl|hockey", 165),
    (r"ufc|boxing|wrestling|aew|wwe|fight", 210),
]
SPORT_EARLY_LEAVERS, SPORT_TAIL = 45, 135
STADIUMS = r"hard rock stadium|loandepot|chase stadium|fiu stadium|orange bowl"
CLOSING_KINDS = r"festival|club|nightlife|party"


def mins(hhmm):
    h, m = map(int, hhmm.split(":"))
    return h * 60 + m


def hhmm_of(total):
    total %= 1440
    return f"{total // 60:02d}:{total % 60:02d}"


def clock_text(a, b):
    """'10:15–11:45 PM' or '11:30 PM–1:30 AM' from minutes since midnight."""
    def part(t):
        t %= 1440
        return f"{(t // 60) % 12 or 12}:{t % 60:02d}", "AM" if t < 720 else "PM"
    (ta, pa), (tb, pb) = part(a), part(b)
    return f"{ta}–{tb} {pb}" if pa == pb else f"{ta} {pa}–{tb} {pb}"


NO_END = "End time not confirmed"
NO_END_TYPE = "unverified: no confirmed end time"


def unknown_end(e):
    """A club night or party with no confirmed closing time: its pickup hours can't be estimated.

    A guessed 2-4 AM window once sent the driver out two hours before a 4 AM close (Factory Town,
    Jan 1, 2027), so these listings show NO_END instead of hours.
    """
    if e.get("end_verified") and e.get("end"):
        return False
    cat = e.get("category", "").lower()
    return cat == "nightlife" or (cat == "special event" and bool(re.search(r"\bparty\b", e.get("title", "").lower())))


def reported_end(e):
    """Closing time the driver saw in person, kept as driver_report {"end": "HH:MM", "source": "..."}."""
    r = e.get("driver_report")
    return r["end"] if isinstance(r, dict) and TIME_RE.match(str(r.get("end", ""))) else None


def pickup_window(e):
    """(window_start, window_end, window_text, window_type) for when the crowd leaves, or None.

    Sports: 45 min before the expected final whistle (early leavers) to 2 h 15 min after it
    (calibrated on an official Lyft bonus zone). Concerts and shows: expected end (official, or
    at least 11:30 PM for evening shows) to 2 h after, 2.5 h at stadiums. Festivals, clubs
    and parties: official closing time to 1 h after. Conventions and anything without a
    usable time keep the researched window.
    """
    text = " ".join([e.get("category", ""), e.get("title", ""), e.get("venue", "")]).lower()
    cat = e.get("category", "").lower()
    official = e.get("end_verified") and e.get("end")
    start = mins(e["start"]) if e.get("start") else None
    if cat == "sports":
        if official:
            end = mins(e["end"])
        elif start is not None:
            end = start + next((n for pat, n in SPORT_LENGTH if re.search(pat, text)), 180)
        else:
            return None
        # Calibrated on Lyft's bonus zone for HEAT vs Kings, Dec 20, 2026 (6 PM tipoff):
        # 7:45-10:45 PM, i.e. 45 min before the expected end (early leavers) to 2 h 15 min after.
        before, after = SPORT_EARLY_LEAVERS, SPORT_TAIL
    elif cat in ("concert", "special event") or re.search(r"concert|tour|show", text):
        if official:
            end = mins(e["end"])
        elif start is not None:
            end = start + 210
            if start >= 17 * 60:
                end = max(end, 23 * 60 + 30)
        else:
            return None
        after = 150 if re.search(STADIUMS, text) else 120
    elif re.search(CLOSING_KINDS, text) and official:
        end, after = mins(e["end"]), 60
    else:
        return None
    if start is not None and end < start:  # official end after midnight
        end += 1440
    if cat == "sports":
        begin = end - before if start is None else max(end - before, start)
    else:
        begin = end
    kind = "estimate from official end time" if official else "estimate: crowd exit after expected end"
    return hhmm_of(begin), hhmm_of(end + after), clock_text(begin, end + after), kind


def apply_window(e):
    bz = e.get("bonus_zone")
    if isinstance(bz, dict) and re.fullmatch(r"\d\d:\d\d", str(bz.get("start", ""))) \
            and re.fullmatch(r"\d\d:\d\d", str(bz.get("end", ""))):
        a, b = mins(bz["start"]), mins(bz["end"])
        b += 1440 if b <= a else 0
        e["window_start"], e["window_end"] = bz["start"], bz["end"]
        e["window"] = clock_text(a, b)
        e["window_type"] = "estimate from an official rideshare bonus zone"
        return e
    if unknown_end(e):
        end = reported_end(e)
        if end:
            a = mins(end)
            e["window_start"], e["window_end"] = end, hhmm_of(a + 60)
            e["window"] = clock_text(a, a + 60)
            e["window_type"] = "estimate from a closing time the driver saw"
        else:
            e.pop("window_start", None)
            e.pop("window_end", None)
            e["window"], e["window_type"] = NO_END, NO_END_TYPE
        return e
    w = pickup_window(e)
    if w:
        e["window_start"], e["window_end"], e["window"], e["window_type"] = w
    return e


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def same_event(a, b):
    """Same listing under a different id: same title, date and venue, or a game at the same venue that day."""
    if a["date"] != b["date"] or norm(a["venue"]) != norm(b["venue"]):
        return False
    return norm(a["title"]) == norm(b["title"]) or (a["category"] == b["category"] == "Sports")


SOCIAL_KEYS = ["social-leads", "social-reddit", "social-x"]
EVIDENCE = re.compile(r"https?://|\b[\w-]+\.(com|org|net|fm|vip|co|live|gov|miami|tv|us|io)\b|\"[^\"]{6,}\"|social-leads\.json", re.I)


def missing_coverage(proposals, keys=None):
    """Checklist keys whose coverage line is missing or doesn't show what was checked.

    Each line must name a page (URL or domain) or a quoted search it used, and the same text can't be
    pasted across more than two keys. This stops a run from claiming "covered by searches" in bulk.
    """
    cov = proposals.get("coverage") or {}
    keys = keys or CHECKLIST
    texts = [str(cov.get(k, "")).strip().lower() for k in keys]
    bad = []
    for k, t in zip(keys, texts):
        if not t:
            bad.append(k)
        elif not EVIDENCE.search(t) or len(t) < 15 or texts.count(t) > 2:
            bad.append(f"{k} (say which page or quoted search you checked)")
    return bad


def clean(p):
    """Return (event, error). Normalizes a proposal into the feed schema."""
    if p.get("confirmed") is not True:
        return None, "not confirmed on an official source"
    missing = [k for k in REQUIRED if not str(p.get(k, "")).strip()]
    if missing:
        return None, "missing " + ", ".join(missing)
    e = {k: p[k] for k in FIELDS if k in p}
    e["id"] = str(e["id"]).strip().lower()
    if not ID_RE.match(e["id"]):
        return None, "bad id"
    for k in ("date", "date_end", "end_date"):
        if e.get(k) and not DATE_RE.match(e[k]):
            return None, "bad " + k
    try:
        date.fromisoformat(e["date"])
    except ValueError:
        return None, "bad date"
    e["start"] = e.get("start") or ""
    for k in ("start", "window_start", "window_end"):
        if e.get(k) and not TIME_RE.match(e[k]):
            return None, "bad " + k
    if not e["source"].startswith("https://"):
        return None, "source must be an https URL"
    if e["priority"] not in ("High", "Medium"):
        return None, "priority must be High or Medium"
    e.setdefault("window", "")
    e["window_type"] = e.get("window_type") or "rough planning estimate"
    if not re.search(r"estimate|unverified", e["window_type"], re.I):
        return None, "window_type must say it is an estimate or unverified"
    e["end_verified"] = e.get("end_verified") is True and bool(TIME_RE.match(e.get("end") or ""))
    if not e["end_verified"]:
        e["end"] = ""
        e.pop("end_date", None)
    e.setdefault("note", "")
    apply_window(e)
    if not e["window"]:
        return None, "missing window (no start time or official end to compute one from)"
    return e, None


def load_state():
    if STATE.exists():
        return json.loads(STATE.read_text())
    return {"advance_sent": [], "day_before_sent": [], "pending_notices": []}


def merge(feed, proposals, today, now):
    today_s = today.isoformat()
    log = []
    notices = []
    current = {}
    for e in feed["events"]:
        if max(last_day(e), window_end_day(e)) < today_s:
            log.append(f"dropped past: {e['id']}")
            continue
        current.setdefault(e["id"], e)  # dedupe existing ids, first wins

    for c in proposals.get("cancellations", []):
        cid = str(c.get("id", "")).strip().lower()
        if cid in current and str(c.get("source", "")).startswith("https://"):
            old = current.pop(cid)
            log.append(f"cancelled: {cid}")
            notices.append({"type": "cancelled", "id": cid, "title": old["title"],
                            "date": old["date"], "source": c["source"],
                            "reason": c.get("reason", "")})
        else:
            log.append(f"ignored cancellation (unknown id or no https source): {cid}")

    seen = set()
    for p in proposals.get("events", []):
        e, err = clean(p)
        if err:
            log.append(f"skipped {p.get('id', '?')}: {err}")
            continue
        if e["id"] in seen:
            log.append(f"skipped duplicate proposal: {e['id']}")
            continue
        seen.add(e["id"])
        if max(last_day(e), window_end_day(e)) < today_s:
            log.append(f"skipped past proposal: {e['id']}")
            continue
        old = current.get(e["id"])
        if old is None:
            twin = next((x for x in current.values() if same_event(x, e)), None)
            if twin:
                if e.get("start") and not twin.get("start"):
                    twin["start"] = e["start"]
                    log.append(f"start time filled from {e['id']}: {twin['id']} {e['start']}")
                else:
                    log.append(f"skipped duplicate of {twin['id']}: {e['id']}")
                continue
            current[e["id"]] = e
            log.append(f"added: {e['id']}")
            continue
        rescheduled = e["date"] != old["date"]
        if not rescheduled and old.get("end_verified") and not e["end_verified"]:
            # keep the verified official end time
            e["end"], e["end_verified"] = old["end"], True
            if old.get("end_date"):
                e["end_date"] = old["end_date"]
        if not rescheduled and old.get("bonus_zone") and not e.get("bonus_zone"):
            e["bonus_zone"] = old["bonus_zone"]  # a reported Lyft/Uber bonus zone beats any estimate
            apply_window(e)
        if not rescheduled and old.get("driver_report"):
            e["driver_report"] = old["driver_report"]
            apply_window(e)
        if rescheduled:
            notices.append({"type": "rescheduled", "id": e["id"], "title": e["title"],
                            "from": old["date"], "to": e["date"], "source": e["source"]})
            log.append(f"rescheduled: {e['id']} {old['date']} -> {e['date']}")
        if e != old:
            current[e["id"]] = e
            if not rescheduled:
                log.append(f"updated: {e['id']}")

    for e in current.values():
        before = (e.get("window_start"), e.get("window_end"))
        apply_window(e)
        if (e.get("window_start"), e.get("window_end")) != before and e["id"] not in seen:
            log.append(f"window recomputed: {e['id']} -> {e['window']}")
    events = sorted(current.values(), key=lambda x: (x["date"], x.get("start") or "99:99", x["id"]))
    out = {"updated_at": now.isoformat(timespec="seconds"),
           "timezone": feed.get("timezone", "America/New_York"),
           "events": events}
    return out, notices, log


DAY_ROLLOVER_HOURS = 4  # the site's (and the rideshare earnings) day runs until 4 AM


def service_day(now):
    """The calendar day a moment belongs to: 12:30 AM on Dec 20 is still Dec 19's night."""
    return (now.astimezone(TZ) - timedelta(hours=DAY_ROLLOVER_HOURS)).date()


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("proposals")
    ap.add_argument("--today")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--skip-coverage", action="store_true", help="for manual fixes only")
    ap.add_argument("--social-only", action="store_true",
                    help="late same-day run from the Mac social-leads job: only the social checklist keys are required")
    a = ap.parse_args(argv)
    now = datetime.now(TZ)
    today = date.fromisoformat(a.today) if a.today else service_day(now)
    feed = json.loads(EVENTS.read_text())
    proposals = json.loads(Path(a.proposals).read_text())
    missing = missing_coverage(proposals, SOCIAL_KEYS if a.social_only else None)
    if missing and not a.skip_coverage:
        print("REFUSED: the proposals have no usable coverage result for: " + ", ".join(missing))
        print("Research those checklist items (scripts/RESEARCH.md), add them to \"coverage\", and run again.")
        return 2
    out, notices, log = merge(feed, proposals, today, now)
    print("\n".join(log) or "no changes")
    print(f"{len(out['events'])} events in feed; {len(notices)} new notices")
    if a.dry_run:
        return 0
    EVENTS.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    if notices:
        state = load_state()
        state["pending_notices"].extend(notices)
        STATE.parent.mkdir(exist_ok=True)
        STATE.write_text(json.dumps(state, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

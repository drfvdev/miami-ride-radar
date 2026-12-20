"""Draft Reddit questions for the alert email. Drafts only: nothing here posts anywhere.

When a High-priority, non-sports event in the next 7 days has no official end time, the alert email
gets up to two short draft questions the owner can post by hand (asking when it ends or for set times).
Rules: at most one draft per subreddit per 7 days, never two drafts for the same event, and the wording
is assembled from varied parts so no draft repeats an earlier one.
"""
import hashlib
import random
from datetime import date, timedelta

WINDOW_DAYS = 7
PER_SUB_DAYS = 7
MAX_DRAFTS = 2

# Subreddits to try for each area, best fit first
SUBS_BY_AREA = [
    (("miami beach", "south beach", "north beach"), ["r/MiamiBeach", "r/Miami", "r/SouthFlorida"]),
    (("fort lauderdale", "sunrise", "hollywood", "broward", "pompano", "davie"),
     ["r/FortLauderdale", "r/SouthFlorida", "r/Miami"]),
]
DEFAULT_SUBS = ["r/Miami", "r/SouthFlorida"]

OPENERS = [
    "", "Quick question: ", "Hey all, ", "Random question, ", "Anyone here know: ", "Hoping someone knows: ",
    "Probably a long shot, but ", "For anyone going: ",
]
QUESTIONS = [
    "what time is {title} at {venue} supposed to end {day}?",
    "does anyone know roughly when {title} wraps up {day}?",
    "has {venue} posted set times or an end time for {title} {day}?",
    "how late do shows like {title} usually go at {venue}? Thinking about {day}.",
    "anyone have the schedule for {title} {day}? Mainly curious when the last act goes on.",
    "when does {title} let out {day}? Trying to plan around the crowd leaving {venue}.",
    "is there a curfew at {venue} for {title} {day}?",
    "what time should I expect {title} at {venue} to finish {day}?",
]
CLOSERS = [
    "", " Thanks!", " Appreciate any info.", " Thanks in advance.", " Any idea helps.",
    " I drive rideshare and want to be nearby when it ends.",
    " I do rideshare and am trying to time pickups.",
    " Planning pickups around it, so even a rough time helps.",
]


def _day(d, today):
    dt = date.fromisoformat(d)
    if dt == today + timedelta(days=1):
        return "tomorrow"
    if dt == today:
        return "tonight"
    return f"this {dt.strftime('%A')} ({dt.strftime('%b')} {dt.day})"


def _subs(e):
    area = (e.get("area", "") + " " + e.get("address", "")).lower()
    for keys, subs in SUBS_BY_AREA:
        if any(k in area for k in keys):
            return subs
    return DEFAULT_SUBS


def needs_question(e, today):
    d = date.fromisoformat(e["date"])
    return (e.get("priority") == "High" and e.get("category") != "Sports"
            and not e.get("end_verified") and today <= d <= today + timedelta(days=WINDOW_DAYS))


def _fingerprint(text):
    return hashlib.sha1(text.lower().encode()).hexdigest()[:12]


def pick(events, state, today, limit=MAX_DRAFTS):
    """Return drafts [{subreddit, event_id, title, date, text}] and update state["reddit_drafts"]."""
    rd = state.setdefault("reddit_drafts", {"by_sub": {}, "events": {}, "used": []})
    cutoff = (today - timedelta(days=PER_SUB_DAYS - 1)).isoformat()
    busy = {s for s, d in rd["by_sub"].items() if d >= cutoff}
    used = set(rd["used"])
    drafts = []
    for e in sorted(events, key=lambda x: (x["date"], x.get("start") or "99:99")):
        if len(drafts) >= limit:
            break
        if not needs_question(e, today) or e["id"] in rd["events"]:
            continue
        sub = next((s for s in _subs(e) if s not in busy), None)
        if not sub:
            continue
        rng = random.Random(f"{e['id']}|{today}|{len(used)}")
        combos = [(o, q, c) for o in OPENERS for q in QUESTIONS for c in CLOSERS]
        rng.shuffle(combos)
        title = e["title"].split(" (")[0].split(":")[0].strip()
        fields = {"title": title, "venue": e.get("venue", "the venue"), "day": _day(e["date"], today)}
        text = None
        for o, q, c in combos:
            body = q.format(**fields)
            cand = (o + (body[0].upper() + body[1:] if not o else body)) + c
            if _fingerprint(cand) not in used and _fingerprint(o + q + c) not in used:
                text = cand
                used |= {_fingerprint(cand), _fingerprint(o + q + c)}
                break
        if not text:
            continue
        busy.add(sub)
        rd["by_sub"][sub] = today.isoformat()
        rd["events"][e["id"]] = today.isoformat()
        drafts.append({"subreddit": sub, "event_id": e["id"], "title": e["title"], "date": e["date"], "text": text})
    rd["used"] = sorted(used)[-500:]
    rd["events"] = {k: v for k, v in rd["events"].items() if v >= (today - timedelta(days=60)).isoformat()}
    return drafts

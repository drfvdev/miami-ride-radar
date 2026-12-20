#!/usr/bin/env python3
"""Exact home-game dates and start times for South Florida teams, from ESPN's public schedule feeds.

Usage:
  python3 scripts/league_schedules.py [--days 14] [--today YYYY-MM-DD] > /tmp/sports.json

Prints {"events": [...], "errors": [...]} in the proposals format update_events.py reads.
Pickup windows are filled in by update_events.py. A team whose feed fails is listed in
"errors" and skipped, so the run can fall back to the team's website.
"""
import argparse
import json
import re
import sys
import urllib.request
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/New_York")
FEED = "https://site.api.espn.com/apis/site/v2/sports/{}/schedule"

# (feed path, team name used in titles and ids, priority, schedule page used as source)
TEAMS = [
    ("basketball/nba/teams/mia", "Miami HEAT", "High", "https://www.nba.com/heat/schedule"),
    ("football/nfl/teams/mia", "Miami Dolphins", "High", "https://www.miamidolphins.com/schedule/"),
    ("football/college-football/teams/2390", "Miami Hurricanes", "High",
     "https://miamihurricanes.com/sports/football/schedule/"),
    ("hockey/nhl/teams/fla", "Florida Panthers", "High", "https://www.nhl.com/panthers/schedule"),
    ("soccer/usa.1/teams/20232", "Inter Miami CF", "High", "https://www.intermiamicf.com/schedule/"),
    ("baseball/mlb/teams/mia", "Miami Marlins", "Medium", "https://www.mlb.com/marlins/schedule"),
]

# Venues we know: name pattern -> (venue, area, address)
VENUES = [
    (r"kaseya", ("Kaseya Center", "Downtown", "601 Biscayne Blvd, Miami, FL 33132")),
    (r"hard rock stadium", ("Hard Rock Stadium", "Miami Gardens", "347 Don Shula Dr, Miami Gardens, FL 33056")),
    (r"amerant", ("Amerant Bank Arena", "Sunrise", "1 Panther Pkwy, Sunrise, FL 33323")),
    (r"loandepot", ("loanDepot park", "Little Havana", "501 Marlins Way, Miami, FL 33125")),
    (r"chase stadium", ("Chase Stadium", "Fort Lauderdale", "1350 NW 55th St, Fort Lauderdale, FL 33309")),
    (r"watsco", ("Watsco Center", "Coral Gables", "1245 Dauer Dr, Coral Gables, FL 33146")),
]
LOCAL_CITIES = {"miami", "miami gardens", "sunrise", "fort lauderdale", "miami beach", "coral gables",
                "hialeah", "hollywood", "doral"}


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def fetch(path):
    req = urllib.request.Request(FEED.format(path), headers={"User-Agent": "miami-ride-radar"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)


def games(data, team, priority, source, first, last, keep_postponed=False):
    out = []
    for ev in data.get("events", []):
        comp = ev["competitions"][0]
        venue = comp.get("venue", {})
        city = (venue.get("address", {}).get("city") or "").lower()
        name = venue.get("fullName") or ""
        known = next((v for pat, v in VENUES if re.search(pat, name.lower())), None)
        if city not in LOCAL_CITIES and not known:
            continue
        when = datetime.fromisoformat(ev["date"].replace("Z", "+00:00")).astimezone(TZ)
        if not first <= when.date() <= last:
            continue
        status = comp.get("status", {}).get("type", {}).get("name", "") or ev.get("status", {}).get("type", {}).get("name", "")
        home = next((c for c in comp["competitors"] if c["homeAway"] == "home"), None)
        away = next((c for c in comp["competitors"] if c["homeAway"] == "away"), None)
        opponent = (away if home and team.split()[-1].lower() in home["team"]["displayName"].lower() else home) or {}
        opp = opponent.get("team", {}).get("displayName", "Opponent")
        v_name, area, address = known or (name, venue.get("address", {}).get("city", ""), f"{name}, {city.title()}, FL")
        e = {
            "id": f"{slug(team.split()[-1])}-{slug(opp.split()[-1])}-{when.date().isoformat()}",
            "title": f"{opp} vs {team}",
            "date": when.date().isoformat(),
            "start": "" if when.strftime("%H:%M") == "00:00" else when.strftime("%H:%M"),  # 00:00 means time TBD
            "end": "", "end_verified": False,
            "category": "Sports", "area": area, "venue": v_name, "address": address,
            "priority": priority, "window": "", "window_type": "rough planning estimate",
            "note": f"{team} home game. Time from the league schedule feed.",
            "source": source, "confirmed": True,
        }
        if status in ("STATUS_POSTPONED", "STATUS_CANCELED"):
            if not keep_postponed:
                continue  # the research step reports cancellations from the team's own notice
            e["_status"] = status
        out.append(e)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--today")
    a = ap.parse_args(argv)
    # before 4 AM it is still last night (the site's day runs until 4 AM)
    first = date.fromisoformat(a.today) if a.today else (datetime.now(TZ) - timedelta(hours=4)).date()
    last = first + timedelta(days=a.days)
    events, errors = [], []
    for path, team, priority, source in TEAMS:
        try:
            events += games(fetch(path), team, priority, source, first, last)
        except Exception as exc:  # one broken feed must not stop the rest
            errors.append(f"{team}: {exc}")
    json.dump({"events": events, "errors": errors}, sys.stdout, indent=2)
    print()
    print(f"{len(events)} local games; {len(errors)} feed errors", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

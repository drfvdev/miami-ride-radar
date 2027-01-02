import json
import sys
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import alerts  # noqa: E402
import update_events as up  # noqa: E402

TODAY = date(2026, 10, 17)
NOW = datetime(2026, 10, 17, 8, 0, tzinfo=up.TZ)


def ev(id, d, **kw):
    e = {"id": id, "title": id.title(), "date": d, "start": "20:00", "end": "", "end_verified": False,
         "category": "Concert", "area": "Downtown", "venue": "Kaseya Center",
         "address": "601 Biscayne Blvd", "priority": "High", "window": "10:15–11:45 PM",
         "window_type": "rough planning estimate", "note": "", "source": "https://example.com/" + id}
    e.update(kw)
    return e


def prop(id, d, **kw):
    return dict(ev(id, d, **kw), confirmed=True)


def feed(*events):
    return {"updated_at": "x", "timezone": "America/New_York", "events": list(events)}


def ids(out):
    return [e["id"] for e in out["events"]]


class Merge(unittest.TestCase):
    def run_merge(self, events, proposals):
        return up.merge(feed(*events), proposals, TODAY, NOW)

    def test_drops_past_keeps_today_and_overnight(self):
        out, _, _ = self.run_merge([ev("old", "2026-10-16"), ev("today", "2026-10-17"),
                                    ev("late", "2026-10-16", end_date="2026-10-17")], {})
        self.assertEqual(sorted(ids(out)), ["late", "today"])

    def test_sets_updated_at(self):
        out, _, _ = self.run_merge([], {})
        self.assertEqual(out["updated_at"], "2026-10-17T08:00:00-04:00")

    def test_adds_confirmed_skips_unconfirmed(self):
        p = prop("new", "2026-10-25")
        u = dict(ev("rumor", "2026-10-25"), confirmed=False)
        out, _, log = self.run_merge([], {"events": [p, u]})
        self.assertEqual(ids(out), ["new"])
        self.assertNotIn("confirmed", out["events"][0])

    def test_unconfirmed_never_replaces_existing(self):
        old = ev("a", "2026-10-25", venue="Kaseya Center")
        out, _, _ = self.run_merge([old], {"events": [dict(ev("a", "2026-10-26"), confirmed=False)]})
        self.assertEqual(out["events"][0], old)

    def test_keeps_listings_not_found_again(self):
        out, _, _ = self.run_merge([ev("a", "2026-10-25")], {"events": []})
        self.assertEqual(ids(out), ["a"])

    def test_dedupes_by_id_and_by_title_date_venue(self):
        out, _, log = self.run_merge([ev("a", "2026-10-25")],
                                     {"events": [prop("b", "2026-10-26"), prop("b", "2026-10-27"),
                                                 dict(prop("a-dup", "2026-10-25"), title="A")]})
        self.assertEqual(ids(out), ["a", "b"])
        self.assertEqual(out["events"][1]["date"], "2026-10-26")

    def test_verified_end_not_downgraded(self):
        old = ev("a", "2026-10-25", end="23:00", end_verified=True)
        out, _, _ = self.run_merge([old], {"events": [prop("a", "2026-10-25", note="new note")]})
        e = out["events"][0]
        self.assertEqual((e["end"], e["end_verified"], e["note"]), ("23:00", True, "new note"))

    def test_keeps_window_times(self):
        out, _, _ = self.run_merge([], {"events": [prop("a", "2026-10-25", category="Convention", start="",
                                                        window_start="16:00", window_end="18:30")]})
        self.assertEqual(out["events"][0]["window_end"], "18:30")

    def test_unverified_end_is_blanked(self):
        out, _, _ = self.run_merge([], {"events": [prop("a", "2026-10-25", end="23:00")]})
        self.assertEqual(out["events"][0]["end"], "")

    def test_reschedule_and_cancel_create_notices(self):
        out, notices, _ = self.run_merge(
            [ev("a", "2026-10-25"), ev("b", "2026-10-26")],
            {"events": [prop("a", "2026-11-02")],
             "cancellations": [{"id": "b", "source": "https://example.com/b", "reason": "illness"},
                               {"id": "zzz", "source": "https://x.com"}]})
        self.assertEqual(ids(out), ["a"])
        self.assertEqual(out["events"][0]["date"], "2026-11-02")
        self.assertEqual([n["type"] for n in notices], ["cancelled", "rescheduled"])

    def test_cancellation_needs_source(self):
        out, notices, _ = self.run_merge([ev("b", "2026-10-26")], {"cancellations": [{"id": "b"}]})
        self.assertEqual((ids(out), notices), (["b"], []))

    def test_rejects_bad_proposals(self):
        bad = [prop("x1", "2026-10-25", source="http://insecure"),
               prop("x2", "2026-10-25", window_type="exact time"),
               prop("x3", "25/10/2026"), prop("X 4", "2026-10-25"),
               prop("x6", "2026-10-25", priority="Low"), prop("x7", "2026-10-25", window_start="9pm"),
               {k: v for k, v in prop("x5", "2026-10-25").items() if k != "venue"}]
        out, _, log = self.run_merge([], {"events": bad})
        self.assertEqual(ids(out), [])
        self.assertEqual(sum(l.startswith("skipped") for l in log), 7)

    def test_real_feed_is_valid_schema(self):
        data = json.loads((ROOT / "events.json").read_text())
        for e in data["events"]:
            cleaned, err = up.clean(dict(e, confirmed=True))
            self.assertIsNone(err, e["id"])


class Coverage(unittest.TestCase):
    def test_lists_missing_items(self):
        cov = {k: f"checked {k}.com: nothing new" for k in up.CHECKLIST if k != "soccer-haiti"}
        self.assertEqual(up.missing_coverage({"coverage": cov}), ["soccer-haiti"])

    def test_rejects_bulk_or_vague_lines(self):
        cov = {k: f"checked {k}.com: nothing new" for k in up.CHECKLIST}
        cov["fillmore"] = "covered by searches, nothing new"
        for k in ("posh", "dice", "tixr"):
            cov[k] = 'searched "Miami party December": nothing'
        bad = up.missing_coverage({"coverage": cov})
        self.assertEqual([b.split()[0] for b in bad], ["fillmore", "posh", "dice", "tixr"])

    def test_social_only_needs_only_social_keys(self):
        cov = {k: "read research/social-leads.json: 3 leads" for k in ["social-leads"]}
        cov.update({"social-reddit": 'searched "site:reddit.com Miami tonight"',
                    "social-x": "x.com search: 2 leads"})
        self.assertEqual(up.missing_coverage({"coverage": cov}, up.SOCIAL_KEYS), [])
        self.assertEqual(len(up.missing_coverage({})), len(up.CHECKLIST))

    def test_refuses_without_coverage(self):
        import tempfile, os
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"events": []}, f)
        try:
            self.assertEqual(up.main([f.name, "--dry-run"]), 2)
        finally:
            os.unlink(f.name)

    def test_research_md_lists_every_key(self):
        text = (ROOT / "scripts" / "RESEARCH.md").read_text()
        self.assertEqual([k for k in up.CHECKLIST if f"`{k}`" not in text], [])


class BacktestGtaWeek(unittest.TestCase):
    """GTA VI launch week (Nov 2026) as a run on Nov 16 would have proposed it from its sources."""

    def test_launch_week_is_listed_with_sensible_windows(self):
        day = date(2026, 11, 16)
        props = [
            prop("gta-fest", "2026-11-21", title="Grand Theft Auto VI: The Festival", start="",
                 category="Festival", venue="Mana Wynwood", window="11:00 PM–1:00 AM",
                 window_type="rough planning estimate"),
            prop("gta-clevelander", "2026-11-19", title="Welcome to Vice City: GTA VI Launch Party",
                 start="17:00", end="19:00", end_verified=True, category="Special event",
                 venue="Clevelander South Beach", priority="Medium", window=""),
            prop("gta-nine1nine", "2026-11-20", title="NINE1NINE GTA VI Launch Party", start="23:00",
                 category="Special event", venue="E11EVEN Miami", priority="Medium", window=""),
            prop("heat-bucks", "2026-11-18", title="Milwaukee Bucks vs Miami HEAT", start="19:00",
                 category="Sports", window=""),
        ]
        out, _, _ = up.merge(feed(), {"events": props}, day, datetime(2026, 11, 16, 8, tzinfo=up.TZ))
        got = {e["id"]: (e.get("window_start"), e.get("window_end")) for e in out["events"]}
        self.assertEqual(got["gta-clevelander"], ("19:00", "21:00"))
        self.assertEqual(got["gta-nine1nine"], (None, None))  # party, closing time not confirmed: no made-up hours
        self.assertEqual(got["heat-bucks"], ("20:45", "23:45"))
        self.assertEqual(next(e for e in out["events"] if e["id"] == "gta-fest")["window"], "11:00 PM–1:00 AM")


class ServiceDay(unittest.TestCase):
    def test_run_at_0030_keeps_last_nights_events(self):
        now = datetime(2026, 12, 20, 0, 30, tzinfo=up.TZ)
        self.assertEqual(up.service_day(now), date(2026, 12, 19))
        out, _, log = up.merge(feed(ev("cfp", "2026-12-19", category="Sports", start="19:30")),
                               {"events": []}, up.service_day(now), now)
        self.assertEqual(ids(out), ["cfp"])

    def test_day_rolls_over_at_4am(self):
        self.assertEqual(up.service_day(datetime(2026, 12, 20, 3, 59, tzinfo=up.TZ)), date(2026, 12, 19))
        self.assertEqual(up.service_day(datetime(2026, 12, 20, 4, 0, tzinfo=up.TZ)), date(2026, 12, 20))
        self.assertEqual(up.service_day(datetime(2026, 12, 20, 13, 5, tzinfo=up.TZ)), date(2026, 12, 20))


class NightlifeWindows(unittest.TestCase):
    def test_club_night_window_from_closing_time(self):
        e = ev("liv-sat", "2026-12-19", title="LIV — Saturday night", category="Nightlife", venue="LIV",
               start="23:00", end="05:00", end_verified=True)
        self.assertEqual(up.pickup_window(e)[:3], ("05:00", "06:00", "5:00–6:00 AM"))

    def test_club_without_confirmed_end_shows_no_hours(self):
        p = prop("e11-sat", "2026-12-19", title="E11EVEN — Saturday night", category="Nightlife",
                 venue="E11EVEN Miami", start="", window="3:00–6:00 AM", window_start="03:00",
                 window_end="06:00", window_type="estimate: peak exit for a 24-hour venue")
        out, _, _ = up.merge(feed(), {"events": [p]}, date(2026, 12, 19), NOW)
        e = out["events"][0]
        self.assertEqual(e["window"], "End time not confirmed")
        self.assertNotIn("window_start", e)
        self.assertNotIn("PICKUP", alerts.text_card(e))

    def test_party_without_confirmed_end_shows_no_hours(self):
        e = up.apply_window(ev("p", "2026-12-19", category="Special event", title="Launch Party"))
        self.assertEqual(e["window"], "End time not confirmed")

    def test_driver_report_sets_window_and_survives_research(self):
        old = ev("ft", "2026-12-19", category="Nightlife", start="", driver_report={"end": "04:00"})
        p = prop("ft", "2026-12-19", category="Nightlife", start="", window="2:00-4:00 AM")
        out, _, _ = up.merge(feed(old), {"events": [p]}, date(2026, 12, 19), NOW)
        self.assertEqual(out["events"][0]["window"], "4:00–5:00 AM")
        p.update(end="05:00", end_verified=True)  # an official closing time still wins
        out, _, _ = up.merge(feed(old), {"events": [p]}, date(2026, 12, 19), NOW)
        self.assertEqual(out["events"][0]["window"], "5:00–6:00 AM")


class KeepThroughWindowEarningsDay(unittest.TestCase):
    """An event stays until the earnings day (4 AM to 4 AM) its pickup window ends in is over."""

    def setUp(self):
        self.space = ev("space", "2026-12-19", category="Nightlife", start="23:00", window="7:00–11:00 AM",
                        window_start="07:00", window_end="11:00")
        self.liv = ev("liv", "2026-12-19", category="Nightlife", start="23:30", window="5:00–6:00 AM",
                      window_start="05:00", window_end="06:00")
        self.e11 = ev("e11", "2026-12-19", category="Nightlife", start="", window="3:00–6:00 AM",
                      window_start="03:00", window_end="06:00")
        self.cfp = ev("cfp", "2026-12-19", category="Sports", start="19:30", window="11:00 PM–12:30 AM",
                      window_start="23:00", window_end="00:30")
        self.heat = ev("heat", "2026-12-19", category="Sports", start="18:00", window="8:30–10:00 PM",
                       window_start="20:30", window_end="22:00")

    def run_at(self, *when):
        now = datetime(*when, tzinfo=up.TZ)
        out, _, _ = up.merge(feed(self.space, self.liv, self.e11, self.cfp, self.heat), {"events": []},
                             up.service_day(now), now)
        return sorted(ids(out))

    def test_sunday_runs_keep_morning_windows(self):
        self.assertEqual(self.run_at(2026, 12, 20, 8, 0), sorted(["space", "liv", "e11"]))
        self.assertEqual(self.run_at(2026, 12, 20, 12, 0), sorted(["space", "liv", "e11"]))
        self.assertEqual(self.run_at(2026, 12, 21, 3, 59), sorted(["space", "liv", "e11"]))

    def test_gone_after_monday_4am(self):
        self.assertEqual(self.run_at(2026, 12, 21, 4, 0), [])

    def test_night_windows_last_through_their_own_earnings_day(self):
        self.assertEqual(self.run_at(2026, 12, 20, 3, 30), sorted(["space", "liv", "e11", "cfp", "heat"]))
        self.assertEqual(up.window_end_day(self.cfp), "2026-12-19")
        self.assertEqual(up.window_end_day(self.space), "2026-12-20")


class SportsDedupe(unittest.TestCase):
    def test_same_venue_same_day_game_is_one_event(self):
        old = ev("panthers-blues-dec21", "2026-12-21", category="Sports", start="", venue="Amerant Bank Arena",
                 window="9:45-11:15 PM")
        p = prop("panthers-blues-2026-12-21", "2026-12-21", category="Sports", start="19:00",
                 title="St. Louis Blues vs Florida Panthers", venue="Amerant Bank Arena", window="")
        out, _, log = up.merge(feed(old), {"events": [p]}, TODAY, NOW)
        self.assertEqual(ids(out), ["panthers-blues-dec21"])
        self.assertEqual(out["events"][0]["start"], "19:00")
        self.assertEqual(out["events"][0]["window_start"], "21:00")

    def test_window_optional_when_computable(self):
        out, _, _ = up.merge(feed(), {"events": [prop("a", "2026-10-25", window="", window_type="")]}, TODAY, NOW)
        self.assertEqual(out["events"][0]["window_start"], "23:30")

    def test_no_window_and_no_time_rejected(self):
        out, _, log = up.merge(feed(), {"events": [prop("a", "2026-10-25", start="", window="")]}, TODAY, NOW)
        self.assertEqual(ids(out), [])


class Windows(unittest.TestCase):
    def win(self, **kw):
        e = up.apply_window(ev("x", "2026-12-03", **kw))
        return e["window_start"], e["window_end"], e["window"]

    def test_stadium_concert_runs_past_midnight(self):
        # Usher & Chris Brown, Hard Rock Stadium, 7:30 PM, no official end: crowd leaves 11:30 PM to 2 AM
        self.assertEqual(self.win(start="19:30", venue="Hard Rock Stadium", title="Usher & Chris Brown"),
                         ("23:30", "02:00", "11:30 PM–2:00 AM"))

    def test_arena_concert(self):
        self.assertEqual(self.win(start="20:30"), ("00:00", "02:00", "12:00–2:00 AM"))

    def test_official_end_used(self):
        self.assertEqual(self.win(start="20:00", end="23:00", end_verified=True)[:2], ("23:00", "01:00"))

    def test_sports_by_sport(self):
        self.assertEqual(self.win(category="Sports", title="Miami HEAT vs Bulls", start="19:30")[:2], ("21:15", "00:15"))
        self.assertEqual(self.win(category="Sports", title="Haiti vs Jamaica friendly", venue="Chase Stadium",
                                  start="20:00")[:2], ("21:10", "00:10"))
        self.assertEqual(self.win(category="Sports", title="Dolphins vs Bills", start="13:00")[:2], ("15:30", "18:30"))

    def test_club_closing_time(self):
        self.assertEqual(self.win(category="Festival", start="16:00", end="04:00", end_verified=True)[:2],
                         ("04:00", "05:00"))

    def test_festival_without_closing_keeps_research(self):
        self.assertEqual(self.win(category="Festival", start="", window_start="15:00", window_end="23:00")[:2],
                         ("15:00", "23:00"))


class RedditDrafts(unittest.TestCase):
    def setUp(self):
        import reddit_drafts
        self.rd = reddit_drafts
        self.events = [ev("show-a", "2026-10-19", title="Show A"), ev("show-b", "2026-10-20", title="Show B"),
                       ev("show-c", "2026-10-21", title="Show C"),
                       ev("beach", "2026-10-21", title="Beach Fest", area="Miami Beach"),
                       ev("game", "2026-10-19", category="Sports"),
                       ev("official", "2026-10-19", end="23:00", end_verified=True),
                       ev("small", "2026-10-19", priority="Medium"),
                       ev("later", "2026-11-05")]

    def test_only_high_non_sports_without_official_end_within_7_days(self):
        state = {}
        drafts = self.rd.pick(self.events, state, TODAY, limit=10)
        self.assertEqual([d["event_id"] for d in drafts], ["show-a", "show-b", "beach"])
        self.assertEqual([d["subreddit"] for d in drafts], ["r/Miami", "r/SouthFlorida", "r/MiamiBeach"])

    def test_one_per_subreddit_per_week_and_no_repeats(self):
        state = {}
        first = self.rd.pick(self.events, state, TODAY)
        self.assertEqual(len(first), 2)
        self.assertEqual(self.rd.pick(self.events, state, TODAY + timedelta(days=1))[0]["subreddit"], "r/MiamiBeach")
        self.assertEqual(self.rd.pick(self.events, state, TODAY + timedelta(days=2)), [])
        later = self.rd.pick([ev("show-d", "2026-10-26", title="Show D")], state, TODAY + timedelta(days=7))
        self.assertEqual(later[0]["subreddit"], "r/Miami")

    def test_wording_never_repeats(self):
        state, seen = {}, set()
        for i in range(60):
            d = TODAY + timedelta(days=7 * i)
            e = ev(f"s{i}", (d + timedelta(days=2)).isoformat(), title="Same Show")
            for draft in self.rd.pick([e], state, d):
                self.assertNotIn(draft["text"], seen)
                seen.add(draft["text"])
        self.assertEqual(len(seen), 60)

    def test_email_gets_drafts(self):
        email = ("S", "body" + alerts.TEXT_FOOTER, alerts.html_page("H", "s", "x"))
        out = alerts.with_drafts(email, [{"subreddit": "r/Miami", "text": "When does Show A end?"}])
        self.assertIn("Copy and post to r/Miami:\n  When does Show A end?", out[1])
        self.assertIn("Copy and post to r/Miami", out[2])
        self.assertIn("nothing is posted for you", out[2])


class Alerts(unittest.TestCase):
    def test_advance_only_new_high_priority(self):
        events = [ev("a", "2026-10-20"), ev("b", "2026-10-21", priority="Medium"), ev("c", "2026-10-22")]
        state = {"advance_sent": ["c"], "day_before_sent": [], "pending_notices": []}
        email, new = alerts.advance_email(events, state, TODAY)
        self.assertEqual([e["id"] for e in new], ["a"])
        self.assertEqual(email[0], "New: A Oct 20")
        self.assertIn("1 new big event", email[2])

    def test_advance_nothing_new(self):
        state = {"advance_sent": ["a"], "day_before_sent": [], "pending_notices": []}
        self.assertEqual(alerts.advance_email([ev("a", "2026-10-20")], state, TODAY), (None, []))

    def test_advance_includes_notices(self):
        state = {"advance_sent": [], "day_before_sent": [], "pending_notices": [
            {"type": "cancelled", "id": "b", "title": "B", "date": "2026-10-26", "source": "https://x"}]}
        email, _ = alerts.advance_email([], state, TODAY)
        self.assertIn("CANCELLED: B", email[1])
        self.assertIn("CANCELLED", email[2])

    def test_day_before_lists_end_and_window(self):
        events = [ev("a", "2026-10-18", end="23:00", end_verified=True), ev("b", "2026-10-18"),
                  ev("c", "2026-10-19")]
        t, (subject, body, html) = alerts.day_before_email(events, TODAY)
        self.assertEqual(t, "2026-10-18")
        self.assertEqual(subject, "Tomorrow Sun Oct 18: 2 events · A, B")
        self.assertIn("Ends 11 PM (official)", body)
        self.assertIn("Ends: not published", body)
        self.assertIn("PICKUP 10:15–11:45 PM (estimate)", body)
        self.assertNotIn("\nC — ", body)
        self.assertIn("waze.com/ul?q=601%20Biscayne%20Blvd", html)
        self.assertIn("google.com/maps/dir/?api=1&amp;destination=601%20Biscayne", html)
        self.assertIn("alerts/img/google-maps.png", html)

    def test_day_before_single_subject(self):
        _, (subject, _, _) = alerts.day_before_email([ev("tini", "2026-10-18", title="TINI · Tour")], TODAY)
        self.assertEqual(subject, "Tomorrow: TINI · pickup 10:15–11:45 PM")

    def test_html_escapes(self):
        self.assertIn("&lt;b&gt;", alerts.html_card(ev("a", "2026-10-18", title="<b>")))

    def test_day_before_none(self):
        self.assertEqual(alerts.day_before_email([], TODAY), ("2026-10-18", None))


if __name__ == "__main__":
    unittest.main()


class DiceEndTimes(unittest.TestCase):
    def run_dice(self, listed, *nights):
        import quick_check as q
        data = [{"name": n, "venues": [{"name": v}], "dates": {"event_start_date": a, "event_end_date": b}}
                for n, v, a, b in nights]
        html = '<script id="__NEXT_DATA__" type="application/json">' + json.dumps(
            {"props": {"pageProps": {"events": data}}}) + "</script>"
        props, fetch = [], q.fetch
        q.fetch = lambda *a, **k: html
        try:
            q.check_dice(listed, date(2027, 1, 2), date(2027, 1, 16), props)
        finally:
            q.fetch = fetch
        return up.merge(feed(*listed), {"events": props}, date(2027, 1, 2), NOW)[0]["events"]

    def test_official_end_replaces_unknown_and_driver_report(self):
        e = ev("cdw", "2027-01-02", category="Nightlife", venue="Factory Town", start="",
               driver_report={"end": "04:00"})
        got = self.run_dice([e], ("CDW", "Factory Town", "2027-01-02T22:00:00-05:00", "2027-01-03T05:00:00-05:00"))[0]
        self.assertEqual((got["start"], got["end"], got["window"]), ("22:00", "05:00", "5:00–6:00 AM"))

    def test_typo_length_and_unlisted_nights_ignored(self):
        e = ev("space", "2027-01-15", category="Nightlife", venue="Club Space")
        got = self.run_dice([e], ("A", "Club Space Miami", "2027-01-15T00:00:00-05:00", "2027-01-16T08:45:00-05:00"),
                            ("B", "AIRE", "2027-01-02T21:00:00-05:00", "2027-01-03T05:00:00-05:00"))
        self.assertEqual([(x["id"], x["window"]) for x in got], [("space", "End time not confirmed")])


class QuickCheck(unittest.TestCase):
    """The 15-minute no-AI check: parsing official pages into adds, time changes and cancellations."""

    def setUp(self):
        import quick_check
        self.q = quick_check
        self.first, self.last = date(2026, 12, 19), date(2027, 1, 2)

    def page(self, *events):
        return ('<html><script type="application/ld+json">' + json.dumps(list(events)) + '</script></html>')

    def ld(self, name, start, status="EventScheduled"):
        return {"@type": "MusicEvent", "name": name, "startDate": start,
                "eventStatus": f"https://schema.org/{status}", "url": "https://www.livenation.com/event/x"}

    def run_page(self, html, events):
        props, cancels, leads = [], [], []
        orig = self.q.fetch
        self.q.fetch = lambda url: html
        try:
            msg = self.q.check_ld_page("test page", "https://x", "Kaseya Center", "Downtown",
                                       "601 Biscayne Blvd, Miami, FL 33132", "High", events,
                                       self.first, self.last, props, cancels, leads)
        finally:
            self.q.fetch = orig
        return msg, props, cancels, leads

    def test_new_show_added_games_and_addons_ignored(self):
        html = self.page(self.ld("BEBESHITO EN CONCIERTO", "2026-12-26T20:00:00-05:00"),
                         self.ld("Chicago Bulls vs Miami HEAT", "2026-12-21T19:30:00-05:00"),
                         self.ld("Kaseya Center All-Access Tour", "2026-12-29T13:00:00-05:00"),
                         self.ld("Far Future Show", "2027-03-01T20:00:00-05:00"))
        msg, props, cancels, _ = self.run_page(html, [])
        self.assertEqual([(p["title"], p["date"], p["start"]) for p in props],
                         [("Bebeshito En Concierto", "2026-12-26", "20:00")])
        self.assertTrue(props[0]["confirmed"])
        self.assertEqual(msg, "ok: 1 shows in the next 14 days")

    def test_time_change_and_cancellation_on_existing_listing(self):
        old = ev("bebeshito-dec26", "2026-12-26", title="Bebeshito: El Comboy Tour USA", venue="Kaseya Center",
                 start="20:00")
        _, props, _, _ = self.run_page(self.page(self.ld("Bebeshito", "2026-12-26T21:00:00-05:00")), [old])
        self.assertEqual([(p["id"], p["start"]) for p in props], [("bebeshito-dec26", "21:00")])
        _, props, cancels, _ = self.run_page(
            self.page(self.ld("Bebeshito", "2026-12-26T20:00:00-05:00", "EventCancelled")), [old])
        self.assertEqual(props, [])
        self.assertEqual(cancels[0]["id"], "bebeshito-dec26")

    def test_postponed_goes_to_leads(self):
        _, props, cancels, leads = self.run_page(
            self.page(self.ld("Some Show", "2026-12-26T20:00:00-05:00", "EventPostponed")), [])
        self.assertEqual((props, cancels), ([], []))
        self.assertEqual(leads[0]["kind"], "status")

    def test_blocked_page_is_an_error(self):
        with self.assertRaises(RuntimeError):
            self.run_page("<html>Access denied</html>", [])


class LyftCalibration(unittest.TestCase):
    def test_heat_kings_matches_lyft_bonus_zone(self):
        # Lyft bonus Dec 20, 2026: Kaseya Center 7:45-10:45 PM for the 6 PM tipoff
        w = up.pickup_window({"category": "Sports", "title": "Miami HEAT vs Sacramento Kings",
                                         "venue": "Kaseya Center", "start": "18:00"})
        self.assertEqual(w[:3], ("19:45", "22:45", "7:45–10:45 PM"))

    def test_bonus_zone_wins_and_survives_a_later_run(self):
        from datetime import datetime
        old = ev("heat-kings-2026", "2026-12-20", title="Miami HEAT vs Kings", category="Sports",
                 venue="Kaseya Center", start="18:00")
        old["bonus_zone"] = {"start": "19:30", "end": "23:00", "app": "Lyft", "source": "driver"}
        up.apply_window(old)
        self.assertEqual(old["window"], "7:30–11:00 PM")
        again = {k: v for k, v in old.items() if k not in ("bonus_zone", "window_start", "window_end", "window")}
        again["window_type"] = "rough planning estimate"
        out, _, _ = up.merge({"events": [old]}, {"events": [again]}, date(2026, 12, 20), datetime.now(up.TZ))
        self.assertEqual(out["events"][0]["window"], "7:30–11:00 PM")


class BonusAlert(unittest.TestCase):
    TODAY = date(2026, 12, 21)
    LYFT = ("Bonus available at Kaseya Center Get a $5 bonus for every pickup within the zone at Kaseya Center "
            "from 9:15 PM, Dec 21 to 12:15 AM, Dec 22. Tap for details.")

    def setUp(self):
        import bonus_alert
        self.b = bonus_alert

    def zone(self, text):
        z = self.b.parse(text, self.TODAY)
        return z and (z["venue"], z["date"], z["start"], z["end"], z["amount"])

    def test_real_lyft_wordings(self):
        self.assertEqual(self.zone(self.LYFT), ("Kaseya Center", "2026-12-21", "21:15", "00:15", "$5"))
        self.assertEqual(self.zone("$6 bonus for every pickup within the zone at Kaseya Center from 7:45 PM to "
                                   "10:45 PM, Dec 20"), ("Kaseya Center", "2026-12-20", "19:45", "22:45", "$6"))

    def test_other_wordings_and_year_end(self):
        self.assertEqual(self.zone("Bonus at Hard Rock Stadium 9-11 PM tomorrow"),
                         ("Hard Rock Stadium", "2026-12-22", "21:00", "23:00", ""))
        self.assertEqual(self.zone("$4 bonus at Factory Town from 1 AM, Jan 1 to 4 AM, Jan 1")[1:4],
                         ("2026-12-31", "01:00", "04:00"))

    def test_which_app(self):
        self.assertEqual(self.b.which_app("auto", self.LYFT), "Lyft")
        self.assertEqual(self.b.which_app("auto", "Uber: earn more"), "Uber")
        self.assertEqual(self.b.which_app("auto", "bonus tonight"), "Lyft or Uber")

    def test_unclear_text_is_unread(self):
        for t in ["", "Your passenger is outside", "Bonus at Kaseya Center tonight", "Bonus at the airport 5 PM to 7 PM",
                  "Bonus at Kaseya Center and Bayfront Park 5 PM to 7 PM", "Bonus at Kaseya Center 5 PM to 5 PM"]:
            self.assertIsNone(self.zone(t), t)

    def game(self, **kw):
        g = ev("heat-bulls", "2026-12-21", title="Miami HEAT vs Bulls", category="Sports", venue="Kaseya Center", **kw)
        return up.apply_window(g)

    def test_saved_once_and_logged_against_our_estimate(self):
        from datetime import datetime
        now = datetime(2026, 12, 21, 14, tzinfo=up.TZ)
        feed, log = {"events": [self.game(start="19:00")]}, {"zones": []}
        z = self.b.parse(self.LYFT, self.TODAY)
        self.assertEqual(self.b.apply(feed, log, z, "Lyft", now)[0], "saved")
        self.assertEqual(feed["events"][0]["window"], "9:15 PM–12:15 AM")
        self.assertEqual((log["zones"][0]["start_off_min"], log["zones"][0]["end_off_min"]), (30, 30))
        self.assertEqual(self.b.apply(feed, log, z, "Lyft", now)[0], "already saved")
        self.assertEqual(len(log["zones"]), 1)

    def test_bonus_far_from_the_exit_is_not_attached(self):
        z = self.b.parse(self.LYFT, self.TODAY)
        self.assertIsNone(self.b.find_event([self.game(start="13:00")], z))
        self.assertIsNone(self.b.find_event([], z))
        show = self.game(start="19:00")
        show["venue"] = "Hard Rock Live"
        self.assertIsNone(self.b.find_event([show], dict(z, venue="LIV")))
        self.assertIsNotNone(self.b.find_event([show], dict(z, venue="Hard Rock Live")))

    def test_public_log_never_shows_the_text(self):
        import contextlib, io, os, tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
            json.dump({"inputs": {"text": "secret passenger words", "app": "Lyft"}}, f)
            f.flush()
            os.environ["GITHUB_EVENT_PATH"], old = f.name, os.environ.get("GITHUB_EVENT_PATH")
            out = io.StringIO()
            try:
                with contextlib.redirect_stdout(out):
                    code = self.b.main(["--dry-run"])
            finally:
                os.environ.pop("GITHUB_EVENT_PATH")
                if old:
                    os.environ["GITHUB_EVENT_PATH"] = old
        self.assertEqual(code, 3)
        self.assertNotIn("secret", out.getvalue())

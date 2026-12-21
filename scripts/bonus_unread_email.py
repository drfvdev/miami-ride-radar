#!/usr/bin/env python3
"""Email the owner a bonus notification that bonus_alert.py could not read. Prints none of its text."""
import json
import os
import sys
from html import escape
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import alerts  # noqa: E402

inputs = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text()).get("inputs") or {}
text = str(inputs.get("text", ""))[:2000]
intro = ("Your iPhone sent this bonus alert, but the radar couldn't match it to a venue and hours. "
         "Show it to Claude so the radar can learn the wording.")
alerts.send("Bonus alert the radar couldn't read", f"{intro}\n\n{text}",
            f"<p>{escape(intro)}</p><blockquote>{escape(text)}</blockquote>", False)

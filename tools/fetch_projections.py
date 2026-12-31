"""This week's public stat projections (Sleeper, ESPN), raw, to test the App against real data before release. No keys, no private data."""
import gzip, json, os, urllib.request
os.makedirs("data/now", exist_ok=True); Y, W = 2026, 17
F = {"players": {"limit": 600, "offset": 0, "filterSlotIds": {"value": [0, 2, 4, 6]}, "sortPercOwned": {"sortAsc": False, "sortPriority": 1}, "filterStatsForTopScoringPeriodIds": {"value": 1, "additionalValue": [f"11{Y}{W}"]}}}
U = {"sleeper": (f"https://api.sleeper.com/projections/nfl/{Y}/{W}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE", {}),
     "espn": (f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{Y}/segments/0/leaguedefaults/3?scoringPeriodId={W}&view=kona_player_info", {"X-Fantasy-Filter": json.dumps(F)})}
for n, (u, h) in U.items():
    for ua in ("npffl-model", ""):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": ua, "Accept": "application/json", **h}), timeout=60) as r: b = r.read()
            print(n, repr(ua), r.status, len(b)); 
            with gzip.open(f"data/now/{n}.json.gz", "wb") as f: f.write(b)
        except Exception as e: print(n, repr(ua), "FAIL", str(e)[:150])

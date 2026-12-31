"""This week's public stat projections (Sleeper, ESPN), raw, to test the App against real data before release. No keys, no private data."""
import gzip, json, os, urllib.request
os.makedirs("data/now", exist_ok=True); Y, W = 2026, 17
def F(lim, off, extra): return json.dumps({"players": {"limit": lim, "offset": off, "filterSlotIds": {"value": [0, 2, 4, 6]}, "sortAppliedStatTotal": {"sortAsc": False, "sortPriority": 1, "value": f"11{Y}{W}"}, **extra}})
B = f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{Y}"
only = {"filterStatsForSourceIds": {"value": [1]}, "filterStatsForSplitTypeIds": {"value": [1]}, "filterStatsForScoringPeriodIds": {"value": [W]}, "filterStatsForExternalIds": {"value": [Y]}}
top = {"filterStatsForTopScoringPeriodIds": {"value": 1, "additionalValue": [f"11{Y}{W}"]}}
K = f"{B}/segments/0/leaguedefaults/3?scoringPeriodId={W}&view=kona_player_info"; P = f"{B}/players?scoringPeriodId={W}&view=kona_player_info"
U = {"a_only": (K, {"X-Fantasy-Filter": F(400, 0, only)}), "b_top": (K, {"X-Fantasy-Filter": F(400, 0, top)}), "c_page2": (K, {"X-Fantasy-Filter": F(100, 100, only)}), "d_playercard": (K.replace("kona_player_info", "kona_playercard"), {"X-Fantasy-Filter": F(100, 0, only)})}
for n, (u, h) in U.items():
    for ua in ("npffl-model",):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": ua, "Accept": "application/json", **h}), timeout=60) as r: b = r.read()
            print(n, repr(ua), r.status, len(b)); 
            with gzip.open(f"data/now/{n}.json.gz", "wb") as f: f.write(b)
        except Exception as e: print(n, repr(ua), "FAIL", str(e)[:150])

"""Public weekly stat projections (Sleeper, ESPN), every regular-season week 2023-26, for testing them as an App input. No keys, no private data."""
import gzip, json, os, time, urllib.request
out = "data/proj"; os.makedirs(out, exist_ok=True)
def get(u, h={}):
    err = ""
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "npffl-model", "Accept": "application/json", **h}), timeout=60) as r: return json.load(r)
        except Exception as e: err = str(e)[:150]; time.sleep(3 * (i + 1))
    print("FAIL", u[:110], err, flush=True); return None
def save(n, d):
    with gzip.open(f"{out}/{n}.json.gz", "wt") as f: json.dump(d, f, separators=(",", ":"))
POS = "&".join(f"position[]={p}" for p in ("QB", "RB", "WR", "TE", "DEF"))
for y in range(2023, 2027):
    S, E = {}, {}
    for w in range(1, 19 if y < 2026 else 18):
        d = get(f"https://api.sleeper.com/projections/nfl/{y}/{w}?season_type=regular&{POS}")
        if d: S[w] = [dict(n=f"{(p.get('player') or {}).get('first_name','')} {(p.get('player') or {}).get('last_name','')}", p=(p.get("player") or {}).get("position"), t=p.get("team"), o=p.get("opponent"), u=p.get("updated_at"), m=p.get("last_modified"), c=p.get("company"), d=p.get("date"), s={k: v for k, v in (p.get("stats") or {}).items() if v and not k.startswith(("adp", "pos_"))}) for p in d if len(p.get("stats") or {}) > 2]
        f = {"players": {"limit": 700, "offset": 0, "filterSlotIds": {"value": [0, 2, 4, 6, 16]}, "sortPercOwned": {"sortAsc": False, "sortPriority": 1}, "filterStatsForTopScoringPeriodIds": {"value": 1, "additionalValue": [f"11{y}{w}"]}}}
        d = get(f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{y}/segments/0/leaguedefaults/3?scoringPeriodId={w}&view=kona_player_info", {"X-Fantasy-Filter": json.dumps(f)})
        if d:
            E[w] = []
            for x in d.get("players", []):
                q = x.get("player", {}); s = [z for z in q.get("stats", []) if z.get("statSourceId") == 1 and z.get("scoringPeriodId") == w and z.get("seasonId") == y]
                if s: E[w].append(dict(n=q.get("fullName"), p=q.get("defaultPositionId"), t=q.get("proTeamId"), a=s[0].get("appliedTotal"), s=s[0].get("stats")))
        print(y, w, len(S.get(w, [])), len(E.get(w, [])), flush=True); time.sleep(0.6)
    save(f"sleeper_{y}", S); save(f"espn_{y}", E)

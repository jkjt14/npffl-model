import numpy as np, pandas as pd, pathlib, sys, itertools
sys.path.insert(0, str(pathlib.Path(__file__).parents[1]))
from engine.contests import NPFFL, PLAYOFF
from engine.lineup import best_lineups
from engine.planner import plan, reach_odds
from engine.project import project
from engine.props import expected_stats

def stat(**k): return pd.DataFrame([dict(dict(py=0,pt=0,it=0,ry=0,cy=0,rc=0,td=0,fl=0,two=0), **k)])
def test_scoring():
    qb = stat(py=400, pt=3, it=1, ry=20)
    assert NPFFL.score(qb, 0)[0] == 10 + 12 - 2 + 2 + 2          # +1 at 300 and +1 more at 400
    assert PLAYOFF.score(qb, 0)[0] == 10 + 18 - 2 + 2 + 2
    wr = stat(cy=100, rc=8, td=1)
    assert NPFFL.score(wr, 0)[0] == 5 + 4 + 6 + 1 and NPFFL.score(wr, 1)[0] == 5 + 8 + 6
    assert PLAYOFF.score(wr, 0)[0] == PLAYOFF.score(wr, 1)[0] == 19

def week():
    X = pd.read_parquet(pathlib.Path(__file__).parents[1]/"data/train.parquet"); return X[(X.season == 2026) & (X.week == 10)].reset_index(drop=True)
def test_salary_lineups():
    d = week(); d["proj"], basis = project(d, NPFFL); d["id"] = d.k; L = best_lineups(d, NPFFL, k=6)
    assert len(L) == 6 and [v for v, _ in L] == sorted((v for v, _ in L), reverse=True)
    for v, ids in L:
        t = d[d.id.isin(ids)]; n = t.pos.value_counts()
        assert len(t) == 9 and t.sal.sum() <= 60000 and n["QB"] == n["DEF"] == 1 and n["RB"] in (2,3) and n["WR"] in (3,4) and n["TE"] in (1,2)
    assert len({frozenset(i) for _, i in L}) == 6
    star = L[0][1][0]; assert all(star not in i for _, i in best_lineups(d, NPFFL, k=2, ban=[star]))
    assert all(star in i for _, i in best_lineups(d, NPFFL, k=2, lock=[star]))
def test_missing_inputs_fall_back():
    d = week(); d["rank"] = np.nan; _, b = project(d, NPFFL); assert (b == "props+di").sum() > 100
    d = week(); d[["py","ry","cy","rc","pt","td"]] = np.nan; p, b = project(d, NPFFL); assert (b == "second+di").sum() > 50

GAMES = [("BUF","PIT",7),("BAL","HOU",3),("KCC","LAC",1),("PHI","GBP",4),("TBB","WAS",3),("LAR","MIN",-1)]
SEED = dict(DEN=1,BUF=2,BAL=3,KCC=4,LAC=5,HOU=6,PIT=7,DET=1,PHI=2,TBB=3,LAR=4,MIN=5,WAS=6,GBP=7)
def test_bracket():
    P = reach_odds(GAMES, ["DEN","DET"], SEED, {t: 0. for t in SEED}, 0, n=4000)
    for q, teams in enumerate((12, 8, 4, 2)): assert abs(sum(p[q] for p in P.values()) - teams) < 1e-6
    assert P["DEN"][0] == 0 and abs(P["DEN"][1] - 1) < 1e-9 and P["BUF"][1] > P["PIT"][1]
def pool():
    r = np.random.default_rng(3); out = []
    for t in SEED:
        for p, k, m in (("QB",1,20),("RB",2,11),("WR",3,12),("TE",1,9),("DEF",1,6)):
            for i in range(k): b = max(1, r.normal(m, 3)); out.append((f"{t}-{p}{i}", p, t, 0 if t in ("DEN","DET") else b, b))
    return pd.DataFrame(out, columns=["id","pos","team","proj","base"])
def test_one_and_done():
    P = reach_odds(GAMES, ["DEN","DET"], SEED, {t: 0. for t in SEED}, 0, n=4000); d = pool(); L = plan(d, PLAYOFF, P, 0)
    now = L["WC"]; assert len(now) == 9 and not any(i[:3] in ("DEN","DET") for i in now)
    everyone = list(itertools.chain(*L.values())); assert len(everyone) == len(set(everyone))
    assert not set(now) & set(plan(d, PLAYOFF, P, 0, used=now)["WC"])
    pts = d.set_index("id").proj; assert pts[plan(d, PLAYOFF, P, 0, save=0)["WC"]].sum() >= pts[now].sum()
def test_props_table():
    p = pd.DataFrame([("a","player_rush_yds",60.5,.5),("a","player_anytime_td",np.nan,.4)], columns=["id","market","point","p_over"])
    s = expected_stats(p, ["id"]).iloc[0]; assert 60 < s.ry < 65 and .3 < s.td < .5

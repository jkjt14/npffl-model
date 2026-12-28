"""Fit engine/weights.json from data/train.parquet, and print an honest check: each season predicted from the others."""
import json, pathlib, sys
import numpy as np, pandas as pd
sys.path.insert(0, str(pathlib.Path(__file__).parents[1]))
from engine.contests import CONTESTS
from engine.project import LEVELS, OFF, W, features, project

def ridge(d, cols, y, lam=2.):
    A = np.column_stack([np.ones(len(d))] + [d[c] for c in cols]); return np.linalg.solve(A.T@A + lam*np.eye(A.shape[1]), A.T@d[y].values)

def fit(X, c):
    y = "y_" + c.name; w = {"rank": {}, "blend": {}, "def": [13.16, -.3556]}
    if c.second_input == "rank":
        for p in OFF:
            t = X[X.pos.eq(p) & (X["rank"] < 120)]; t = t.assign(a=np.log(t["rank"]), b=np.sqrt(t["rank"])); w["rank"][p] = ridge(t, ["a","b"], y, 1.).round(4).tolist()
    d = features(X, c, w)
    for lv in LEVELS:
        m = d[list(lv)].notna().all(axis=1) & ((d.second >= 4) if lv == ("second","di") else True)
        w["blend"]["+".join(lv)] = {p: ridge(d[m & d.pos.eq(p)], list(lv), y).round(4).tolist() for p in OFF}
    if c.name == "playoff":
        t = X[X.pos.eq("DEF") & X[y].notna()]; w["def"] = np.linalg.lstsq(np.column_stack([np.ones(len(t)), t.oimp]), t[y], rcond=None)[0].round(4).tolist()
    return w

if __name__ == "__main__":
    X = pd.read_parquet(pathlib.Path(__file__).parents[1]/"data/train.parquet"); out = {}
    for c in CONTESTS.values():
        y = "y_" + c.name; P = pd.concat([project(X[X.season == s], c, {c.name: fit(X[X.season != s], c)})[0] for s in X.season.unique()]); X["p_" + c.name] = P
        f = features(X, c, fit(X, c)); m = X.pos.isin(OFF) & (P >= 6) & f.second.notna() & f.props.notna()
        print(c.name, "players", int(m.sum()), {n: (round(v[m].corr(X[y][m]), 3), round((v[m] - X[y][m]).abs().mean(), 2)) for n, v in {"blend": P, "props only": f.props, c.second_input: f.second}.items()}, "(correlation, average miss)")
        out[c.name] = fit(X, c)
    W.write_text(json.dumps(out, indent=1))
    if "--save" in sys.argv: X.to_parquet("/tmp/loso.parquet")
    (W.parents[1]/"app/web/weights.js").write_text("// Written by tools/train.py\nexport default " + json.dumps(out["npffl"]) + ";\nexport const PLAYOFF = " + json.dumps(out["playoff"]) + ";\n")

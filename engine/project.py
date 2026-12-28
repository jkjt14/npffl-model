"""Blend props, a second opinion (expert ranking or season form) and the Vegas team total into one projection.
Weights are fitted per contest and position by tools/train.py and stored in engine/weights.json."""
import json, pathlib
import numpy as np, pandas as pd
from .props import prop_points

W = pathlib.Path(__file__).with_name("weights.json")
OFF = ["QB", "RB", "WR", "TE"]
LEVELS = (("second", "props", "di"), ("props", "di"), ("second", "di"))   # best available inputs win

def features(df, contest, w):
    """Needs: pos, imp (team implied points), oimp (opponent's), stat columns from props, and rank or form."""
    d = df.copy(); d["di"] = d.imp - 22.5; d["props"] = prop_points(d, contest)
    if contest.second_input == "rank":
        k = np.array([w["rank"].get(p, [np.nan]*3) for p in d.pos], float)
        d["second"] = np.where(d["rank"] < 120, k[:,0] + k[:,1]*np.log(d["rank"]) + k[:,2]*np.sqrt(d["rank"]), np.nan)
        d["second"] = d.second.clip(lower=.1)
    else: d["second"] = d.form
    return d

def project(df, contest, weights=None):
    w = (weights or json.loads(W.read_text()))[contest.name]; d = features(df, contest, w)
    out = pd.Series(np.nan, index=d.index); basis = pd.Series("", index=d.index)
    for lv in LEVELS:
        key = "+".join(lv)
        for p in OFF:
            m = out.isna() & d.pos.eq(p) & d[list(lv)].notna().all(axis=1)
            if lv[0] == "second" and len(lv) == 2: m &= d.second >= 4
            c = w["blend"][key][p]; out[m] = c[0] + d.loc[m, list(lv)].values @ np.array(c[1:]); basis[m] = key
    m = d.pos.eq("DEF"); a, b = w["def"]; out[m] = a + b*d.loc[m, "oimp"]; basis[m] = "vegas"
    return out.clip(lower=0), basis

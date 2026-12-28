"""Sportsbook lines -> expected stats, calibrated on 2023-24 results."""
import numpy as np, pandas as pd
from scipy.optimize import brentq
from scipy.stats import norm, poisson

LINES = {  # stat: (market, base, per yard/catch, per yard/catch x lean of the odds)
    "py": ("player_pass_yds", 29.6511, .87323, .041757),
    "ry": ("player_rush_yds", 3.85314, .96532, .35807),
    "cy": ("player_reception_yds", 5.67882, .98798, .4271),
    "rc": ("player_receptions", .39417, .95089, .49162)}

def _poisson_mean(line, p):
    if np.isnan(line) or np.isnan(p): return np.nan
    p = min(max(p, .03), .97)
    return brentq(lambda m: poisson.sf(np.floor(line), m) - p, .01, 8)

def expected_stats(props, by):
    """props: long table [*by, market, point, p_over (vig removed)] -> one row per player with py ry cy rc pt td."""
    p = props.drop_duplicates(by + ["market"]).set_index(by + ["market"])[["point", "p_over"]].unstack("market")
    col = lambda f, m: p[(f, m)].astype(float) if (f, m) in p else pd.Series(np.nan, index=p.index)
    out = pd.DataFrame(index=p.index)
    for stat, (m, a, b, c) in LINES.items():
        line = col("point", m); z = norm.ppf(col("p_over", m).clip(.02, .98)); out[stat] = a + b*line + c*line*z
        if stat == "ry": out[stat] = np.minimum(np.maximum(out[stat], .5*line), 1.6*line + 1)
    out["pt"] = .52142 + .6018*np.array([_poisson_mean(a, b) for a, b in zip(col("point","player_pass_tds"), col("p_over","player_pass_tds"))])
    out["td"] = (-.00797 + .82535*-np.log(1 - col("p_over","player_anytime_td").clip(.01,.95))).clip(lower=0)
    return out.reset_index()

def prop_points(df, contest):
    """Expected points under a contest's scoring. NaN when the core lines for the position are missing."""
    c, pos = contest, df.pos; te = pos.eq("TE"); rec = c.rec + (c.rec_te - c.rec)*te
    qb = c.pass_yd*df.py + c.pass_td*df.pt + c.pick*.75 + c.rush_yd*df.ry.fillna(10) + c.td*df.td.fillna(.1) - .4
    rb = c.rush_yd*df.ry + c.rec_yd*df.cy.fillna(10) + rec*df.rc.fillna(1.2) + c.td*df.td - .1
    wr = c.rec_yd*df.cy + rec*df.rc.fillna(df.cy/11.5) + c.td*df.td - .05
    return pd.Series(np.select([pos.eq("QB"), pos.eq("RB"), pos.isin(["WR","TE"])], [qb, rb, wr], np.nan), index=df.index)

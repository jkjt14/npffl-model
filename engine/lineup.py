"""Salary-cap lineups: the best one, plus the near-ties. Lineups within about a point are a coin flip, so show them all."""
import numpy as np, scipy.sparse as sp
from scipy.optimize import Bounds, LinearConstraint, milp

def best_lineups(pool, contest, k=8, lock=(), ban=(), within=None):
    """pool: DataFrame with id, pos, sal, proj. Returns [(projected points, [ids])], best first."""
    d = pool[pool.proj.gt(0) & ~pool.id.isin(ban)].reset_index(drop=True); n = len(d); rows, lo, hi = [], [], []
    def add(r, a, b): rows.append(np.asarray(r, float)); lo.append(a); hi.append(b)
    add(np.ones(n), contest.size, contest.size)
    for p, a, b in contest.slots: add(d.pos.eq(p), a, b)
    if contest.cap: add(d.sal, 0, contest.cap)
    missing = set(lock) - set(d.id)
    if missing: raise ValueError(f"locked players not in the pool: {sorted(missing)}")
    for i in lock: add(d.id.eq(i), 1, 1)
    out = []
    while len(out) < k:
        s = milp(-d.proj.values, constraints=LinearConstraint(sp.csr_matrix(np.array(rows)), lo, hi), integrality=np.ones(n), bounds=Bounds(0, 1))
        if s.x is None: break
        x = s.x > .5; v = float(d.proj[x].sum())
        if within is not None and out and v < out[0][0] - within: break
        out.append((v, d.id[x].tolist())); add(x, 0, contest.size - 1)
    return out

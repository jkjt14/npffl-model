"""One-and-done planning for the Playoff Challenge.
Each round: simulate the rest of the bracket, then choose this round's lineup together with the future ones,
so a star is saved only when his team is likely enough to still be playing. Re-run every round."""
from math import erf
import numpy as np, scipy.sparse as sp
from scipy.optimize import Bounds, LinearConstraint, milp

ROUNDS = ["WC", "DIV", "CON", "SB"]
AFC = set("BAL BUF CIN CLE DEN HOU IND JAC KCC LVR LAC MIA NEP NYJ PIT TEN".split())

def win_prob(spread): return .5*(1 + erf(spread/13/2**.5))

def reach_odds(games, byes, seed, rating, rnd, n=20000, home=2., rng=None):
    """games: [(home, away, home favored by)] this round. seed: 1 is best within a conference.
    Returns {team: chance of playing in each of the four rounds}, with the NFL's reseeding."""
    rng = rng or np.random.default_rng(0); teams = [t for g in games for t in g[:2]] + list(byes)
    P = {t: np.zeros(4) for t in teams}
    for g in games: P[g[0]][rnd] = P[g[1]][rnd] = 1
    p0 = np.array([win_prob(g[2]) for g in games])
    for u in rng.random((n, len(games))):
        alive = list(byes) + [g[0] if x < p else g[1] for g, x, p in zip(games, u, p0)]; q = rnd + 1
        while q < 4:
            for t in alive: P[t][q] += 1/n
            if q == 3: break
            nxt = []
            for conf in (True, False):
                z = sorted((t for t in alive if (t in AFC) == conf), key=seed.get)
                for i in range(len(z)//2):
                    a, b = z[i], z[-1-i]; nxt.append(a if rng.random() < win_prob(rating[a] - rating[b] + home) else b)
            alive = nxt; q += 1
    return P

def plan(pool, contest, reach, rnd, used=(), save=1.):
    """pool: id, pos, team, proj (this round, 0 if not playing), base (typical game). save: how hard to hold players back
    (0 = most points now, 1 = most expected points overall). Returns {round: [ids]}; only this round's list is final."""
    d = pool[~pool.id.isin(used) & pool.team.isin(list(reach))].reset_index(drop=True); n = len(d)
    if not n: return {}
    V = [d.proj.fillna(0).values] + [save*d.base.values*np.array([reach[t][q] for t in d.team]) for q in range(rnd + 1, 4)]
    R = len(V); rows, lo, hi = [], [], []
    for r in range(R):
        def add(mask, b): a = np.zeros(n*R); a[r*n:(r+1)*n] = mask; rows.append(a); lo.append(0); hi.append(b)
        for p, _, most in contest.slots: add(d.pos.eq(p), most)
        for g, b in ((["RB","WR","TE"], 7), (["RB","WR"], 6), (["RB","TE"], 4), (["WR","TE"], 5)): add(d.pos.isin(g), b)   # one flex, not three
    A = sp.vstack([sp.csr_matrix(np.array(rows)), sp.hstack([sp.eye(n)]*R)]).tocsr()
    s = milp(-np.concatenate(V), constraints=LinearConstraint(A, lo + [0]*n, hi + [1]*n), integrality=np.ones(n*R), bounds=Bounds(0, 1))
    x = s.x.reshape(R, n) > .5
    return {ROUNDS[rnd + r]: d.id[x[r] & (V[r] > 0)].tolist() for r in range(R)}

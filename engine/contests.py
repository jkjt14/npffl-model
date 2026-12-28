"""Everything that differs between contests lives here. The rest of the engine is shared."""
from dataclasses import dataclass

@dataclass(frozen=True)
class Contest:
    name: str
    pass_yd: float
    pass_td: float
    rec: float          # points per catch, RB/WR
    rec_te: float       # points per catch, TE
    bonus: tuple        # (stat, yards, points, tight ends too?)
    slots: tuple        # (position, fewest, most)
    size: int = 9
    cap: int | None = None      # salary cap, or None
    one_and_done: bool = False
    second_input: str = "rank"  # what the props are blended with: expert "rank" or season "form"
    rush_yd: float = .1
    rec_yd: float = .05
    td: float = 6.
    pick: float = -2.
    fumble: float = -2.
    two_pt: float = 2.

    def score(self, s, te):
        """Points from a stat table with columns py pt it ry cy rc td fl two (TDs are rushing+receiving+return)."""
        p = (s.py*self.pass_yd + s.pt*self.pass_td + s.it*self.pick + s.ry*self.rush_yd + s.cy*self.rec_yd
             + s.rc*(self.rec + (self.rec_te - self.rec)*te) + s.td*self.td + s.fl*self.fumble + s.two*self.two_pt)
        for stat, yards, pts, tes in self.bonus:
            p = p + (s[stat] >= yards)*pts*(1 if tes else 1 - te)
        return p

NPFFL = Contest("npffl", .025, 4., .5, 1.,
    (("py",300,1,True),("py",400,1,True),("ry",100,1,False),("ry",200,1,False),("cy",100,1,False),("cy",200,1,False)),
    (("QB",1,1),("RB",2,3),("WR",3,4),("TE",1,2),("DEF",1,1)), cap=60000)

PLAYOFF = Contest("playoff", 1/40, 6., 1., 1.,
    (("py",400,2,True),("ry",200,2,True),("cy",200,2,True)),
    (("QB",1,1),("RB",2,3),("WR",3,4),("TE",1,2),("DEF",1,1)), one_and_done=True, second_input="form")

CONTESTS = {c.name: c for c in (NPFFL, PLAYOFF)}

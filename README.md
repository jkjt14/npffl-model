# npffl-model

One projection engine, two contests.

| | NPFFL season | Playoff Challenge |
|---|---|---|
| Limit | $60,000 salary cap | each player once |
| Passing TD / catch | 4 / 0.5 (TE 1) | 6 / 1 |
| Optimizer | `engine/lineup.py` | `engine/planner.py` |

Shared: `props.py` (lines to stats), `project.py` (blend), `contests.py` (every scoring and roster difference).

- `python tools/train.py` refits `engine/weights.json` and prints a leave-one-season-out check.
- `python -m pytest -q` runs the tests.
- Keys never go in this repo. They live in GitHub Actions / Cloudflare secrets only.
- The planner uses public data only. It never reads contest entries.

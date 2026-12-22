# Phase B: State-Initialised Dynamics Calibration (CAL01)

Data source: `benchmark` (ORGANISER BENCHMARK - synthetic). Historical calibration using all cleaned weather packets up to step 72 (not a forecast).

## B1: LOCO Folds (Consecutive 12-step Transitions)

| Held Transition | Chosen speedScale | Chosen burnDuration | Train Combined LL | Held new12 LL | Held burn LL | E[new12]/Obs | E[burn]/Obs |
|---|---:|---:|---:|---:|---:|---:|---:|
| 18->30 | -0.15 | 6 | 0.2833 | 0.0793 | 0.0932 | 399.5/399 | 238.6/209 |
| 30->42 | -0.2 | 6 | 0.2516 | 0.1464 | 0.1573 | 587.7/642 | 322.9/338 |
| 42->54 | -0.15 | 6 | 0.2364 | 0.1812 | 0.1712 | 868.3/849 | 464.2/404 |
| 54->66 | -0.15 | 6 | 0.2042 | 0.2769 | 0.1727 | 852.2/860 | 430.4/398 |

## B3: Old (from-ignition) vs New (state-initialised) Side-by-Side

- Old: `speedScale=-0.2, burnDuration=6` | 12-step new12 LL=0.1620, burn LL=0.1450 | 6-step true-state new6 LL=0.1144, PR=0.8998, E[n6]=1545.9/1693
- New: `speedScale=-0.15, burnDuration=6` | 12-step new12 LL=0.1601, burn LL=0.1430 | 6-step true-state new6 LL=0.1127, PR=0.8993, E[n6]=1601/1693
- Gate: wins 1/4 transitions on new12 LL, 2/4 on combined LL, 4/5 cutoffs on 6-step true-state new6 LL.

## B2: Neighbour-Combination, Burn-Distribution, and Moisture Variants

| Variant | 12-step new12 LL | 12-step burn LL | Combined LL | Wins (/4) | 6-step n3 LL | 6-step n6 LL | 6-step n6 PR | Wins (/5) | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Baseline: noisy-OR + fixed dur | 0.1601 | 0.1430 | 0.2316 | 0/4 | 0.0852 | 0.1127 | 0.8993 | 0/5 | BASE |
| Neighbour rule: max | 0.2092 | 0.1579 | 0.2882 | 0/4 | 0.0961 | 0.1343 | 0.8909 | 0/5 | REJECT |
| Neighbour rule: damped (0.85) | 0.1776 | 0.1512 | 0.2532 | 0/4 | 0.0894 | 0.1191 | 0.9015 | 0/5 | REJECT |
| Neighbour rule: damped (0.70) | 0.2425 | 0.1836 | 0.3343 | 0/4 | 0.0958 | 0.1363 | 0.9046 | 0/5 | REJECT |
| Burn dist: uniform [d-2, d+2] | 0.1594 | 0.1409 | 0.2298 | 3/4 | 0.0852 | 0.1128 | 0.8991 | 0/5 | REJECT |
| Burn dist: geometric (mean d) | 0.1759 | 0.1707 | 0.2612 | 0/4 | 0.0863 | 0.1156 | 0.8987 | 0/5 | REJECT |
| Dynamic moisture +1.0 (unvalidated by transitions) | 0.1655 | 0.1485 | 0.2398 | 0/4 | 0.0876 | 0.1136 | 0.8966 | 1/5 | REJECT |
| Dynamic moisture +2.0 (unvalidated by transitions) | 0.1731 | 0.1536 | 0.2499 | 0/4 | 0.0884 | 0.1152 | 0.8939 | 2/5 | REJECT |
| Dynamic moisture -1.0 (unvalidated by transitions) | 0.1649 | 0.1467 | 0.2383 | 0/4 | 0.0871 | 0.1151 | 0.8999 | 1/5 | REJECT |

### Re-fit speedScale fairness check

| Variant | Best speedScale | 12-step new12 LL | 12-step burn LL | Combined LL | Wins (/4) | 6-step n6 LL | Wins (/5) |
|---|---:|---:|---:|---:|---:|---:|---:|
| max (re-fit speed) | 0.15 | 0.1663 | 0.1422 | 0.2374 | 2/4 | 0.1205 | 0/5 |
| damped 0.85 (re-fit speed) | 0.05 | 0.1609 | 0.1444 | 0.2331 | 2/4 | 0.1113 | 5/5 |

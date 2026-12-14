# Asymmetric · North Pier delay map

[Open the interactive case](https://danieldemissie.com/showcase/asymmetric-lab/) · [Read the input](cases/north-pier.json) · [Inspect the replay](web/case.json)

Two reports disagree about a shipment of motor housings. Dispatch puts the chance of a 24-hour delay at **55%**. The carrier puts a 48-hour delay at **68%**. A shipment that arrives at least 48 hours late is also at least 24 hours late. Taken together, those estimates fail a basic consistency check.

Asymmetric shows how to find the conflicting reports, follow the assumptions behind them and explain why a later message doesn’t necessarily settle the matter.

![Interactive North Pier graph with conflicting estimates, sources and route evidence](docs/preview.png)

**Scope.** This is a synthetic logistics case built on a public extraction of an existing ontology engine. All seven signals, eight relationships, ten reports and numerical estimates were created for this example. There are no live feeds, customers, investment recommendations or trading functions.

## A one-minute walkthrough

1. At **08:12**, select **48h delay**. Check the carrier’s note. Its estimate includes bookings from a second vessel, which makes the two reports unsafe to compare directly.
2. Select **Late report** and open **Event log**. Record 9 would make the numbers appear consistent, but its observation at 07:58 predates the current 08:03 dispatch estimate. It stays in the log as stale.
3. Select **Correction**. The carrier’s scoped estimate of 31% clears the mismatch. The original report remains visible and the correction links back to it.
4. On **Signal map**, select **Line stoppage**. Step through three routes from high winds. Raise the minimum link score to 65 and only one route remains. At 80 none remains. The estimates are unchanged.
5. Open **Test estimates**. Try two equal percentages and then raise the 48h estimate by a point. This tests the constraint without rewriting the audit trail.

## What the replay measures

| Checkpoint UTC | Records received | 24h delay | 48h delay | Excess | Stale reports |
| --- | ---: | ---: | ---: | ---: | ---: |
| 08:06 baseline | 7 | 55% | 24% | 0 pp | 0 |
| 08:12 revised carrier report | 8 | 55% | 68% | 13 pp | 0 |
| 08:15 late arrival | 9 | 55% | 68% | 13 pp | 1 |
| 08:20 scoped correction | 10 | 55% | 31% | 0 pp | 1 |

“Excess” is the positive part of the child estimate minus its parent, in percentage points. Matching scope, delivery deadline and information matter. A violation flags a comparison for review. Passing only establishes this one necessary condition. It cannot establish that any probability is accurate.

## Engineering

| Component | Responsibility |
| --- | --- |
| [Typed records](ontology/models.py) | Frozen Pydantic values validate percentages, identifiers, known fields and timezone-aware observations. |
| [Ontology store](ontology/store.py) | Append nodes and hypotheses under an async lock. Reject duplicate IDs, missing endpoints and malformed parent links. Notify subscribers after mutation. |
| [Graph](ontology/graph.py) | Use breadth-first traversal for structural questions and bounded, directed depth-first traversal for operational routes. Guard cycles per path. |
| [Event log](ontology/event_log.py) | Assign consecutive receipt numbers under a lock. Preserve observation time, receipt time, case ID and correction provenance. |
| [Replay builder](build.py) | Project the newest eligible observation for each signal, check nested estimates and produce a reproducible JSON file. |
| [Browser reader](web/lab.mjs) | Render the case from static data, inspect sources, compare routes, filter reports and test hypothetical values locally. |

**Provenance.** The graph queries, event log, store and typed model structure are adapted from Asymmetric’s original Python ontology. This release narrows the domain to signals, typed links and observations. The synthetic case, subset rule, stale-report policy, replay export and interactive reader were added for this demonstration. The repository contains no private operational records or external service connections. AI coding assistance supported the extraction, implementation, tests and documentation.

### Two kinds of links

Dependency and timing links are scenario hypotheses. Each has an illustrative strength from 0 to 100. The engine keeps simple directed paths up to five hops long and ranks them by their weakest link, then by fewest hops and finally by node IDs. Scores express neither probability nor measured causality. An absent route means that the current filter excludes it.

The subset link is a logical constraint. It always stays visible and never generates a path or a forecast. Selecting the 48h node shows the route to its parent with the subset relationship identified separately.

### Replay policy

The log orders reports by receipt. At a given checkpoint an estimate can replace a prior estimate only if its observation time is at least as recent. Equal observation times resolve by receipt order. Corrections are new events. Older arrivals remain visible as stale without changing the selected estimate.

This implementation is in memory, scoped to one case and one process. The static reader consumes four checkpoints and eight precomputed traversal configurations. It reads no external APIs. Enumerating simple paths can get expensive on dense graphs, so the demo bounds depth and graph size. A deployment handling live reports would also need persistent ordering, identity, access control, source reconciliation and explicit policies for disputed timestamps.

## Run locally

Python 3.11 serves the existing interface without installing project dependencies.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open [localhost](http://127.0.0.1:8000/). To rebuild or validate the static data, use another shell from the repo root with Python 3.11 and Node 22.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python build.py --check
python -m unittest discover -s tests -v
node --test tests/browser.test.mjs
```

Running `python build.py` rewrites [web/case.json](web/case.json) from the case fixture. The reader’s labels, layout and walkthrough target this specific case.

## Verification

- [13 Python tests](tests/test_replay.py) cover the saved replay, cutoff boundaries, immutable records, concurrent appends, invalid inputs, graph cycles, directed queries and filters.
- [Four JavaScript tests](tests/browser.test.mjs) check all 10,201 integer percentage pairs, event status partitions and every precomputed path configuration against an independent browser-side enumeration.
- [A Chrome smoke test](tests/smoke.js) checks layout across 10 widths from 320 through 1,440 pixels, replay controls, filters, alternate routes, slider reset and returning from the event log to a selected signal.
- [An example CI workflow](docs/ci-example.yml) runs the offline checks in GitHub Actions when placed in `.github/workflows/`.

With the local server running and Chrome installed, the optional smoke test uses Playwright CLI.

```sh
npx --yes @playwright/cli -s=asymtrace open http://127.0.0.1:8000/ --browser=chrome
npx --yes @playwright/cli -s=asymtrace run-code --filename=tests/smoke.js
npx --yes @playwright/cli -s=asymtrace close
```

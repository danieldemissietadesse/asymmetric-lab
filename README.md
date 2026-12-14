# Asymmetric · Trading replay

[Open the interactive simulation](https://danieldemissie.com/showcase/asymmetric-lab/) · [Read the market fixture](cases/north-pier.json) · [Inspect the replay](web/case.json)

**Why would a trading system ignore a 68% forecast when a contract costs 30¢?** The forecast counts every time an index touches 105 during the day. The contract pays only if the index *closes* at 105 or higher. Using the wrong event definition makes the position look attractive.

Asymmetric is a trading system that connects source evidence, forecasts and portfolio risk checks. This public simulation follows one synthetic event contract through those checks. It preserves the signal graph, report history and correction trail so you can see why the decision changes.

![Asymmetric paper trading replay showing a blocked position and a 13-point forecast conflict](docs/preview.png)

## Replay the decision

1. At **08:12**, select **Close ≥ 105** on the map. The threshold model assigns it 68% while the less restrictive **Close ≥ 100** has 55%. A close at 105 also clears 100, so the forecasts conflict. The paper position stays at zero.
2. Select **Late report** and open **Event log**. Record 9 suggests 74% for the lower threshold, enough to hide the mismatch. Its 07:58 observation predates the current 08:03 estimate and stays in the log as stale.
3. Select **Correction**. Record 10 fixes the forecast definition. Open **Risk check** to see the new edge and the two possible settlement outcomes. Reduce the maximum loss to $2.00. The position shrinks from 25 contracts to seven, costing $1.89.
4. On **Signal map**, select **Broad rally** and step through three routes from demand. Raise the minimum link score to 65 and only one route remains. At 80 none remains. The recorded forecasts stay fixed.
5. Open **Test estimates**. Try two equal probabilities, then raise the higher threshold's estimate by a point. This checks the constraint independently of the recorded paper scenario.

## Paper position accounting

Each YES contract pays $1 if the fictional North Pier Index (NPX) closes at 105 or higher at 20:00 UTC. Otherwise it pays $0. The simulation uses integer cents, a 1¢ fee per contract, a minimum estimated edge of 3¢ and a default loss cap of $10. Each checkpoint is a separate hypothetical position.

| Time UTC | Close ≥ 100 | Close ≥ 105 | Ask × size | Net edge | Paper position |
| --- | ---: | ---: | ---: | ---: | --- |
| 08:06 baseline | 55% | 24% | 24¢ × 18 | −1¢ | Watch |
| 08:12 mismatch | 55% | 68% | 30¢ × 12 | Withheld | Blocked |
| 08:15 late report | 55% | 68% | 29¢ × 20 | Withheld | Blocked |
| 08:20 correction | 55% | 31% | 26¢ × 25 | +4¢ | 25 YES |

At the correction, the forecast implies a 31¢ expected payout. Subtracting the 26¢ ask and 1¢ fee leaves a 4¢ modeled edge. The cap covers 37 contracts, but only 25 are available. At the quoted price, those 25 would cost **$6.75**. A YES settlement would leave a profit of $18.25 and a NO settlement a loss of $6.75.

All quotes, forecasts and companies in this scenario are fictional. The replay assumes the displayed price is available up to the displayed size. It has no live feeds, brokerage connections, order submission or settlement history. The outcomes illustrate the mechanics of the risk check and establish no trading performance.

## Engineering

| Component | Responsibility |
| --- | --- |
| [Typed records](ontology/models.py) | Frozen Pydantic values validate percentages, identifiers, known fields and timezone-aware observations. |
| [Ontology store](ontology/store.py) | Append nodes and hypotheses under an async lock. Reject duplicate IDs, missing endpoints and malformed parent links. Notify subscribers after mutation. |
| [Graph](ontology/graph.py) | Use breadth-first traversal for structural questions and bounded, directed depth-first traversal for operational routes. Guard cycles per path. |
| [Event log](ontology/event_log.py) | Assign consecutive receipt numbers under a lock. Preserve observation time, receipt time, case ID and correction provenance. |
| [Replay builder](build.py) | Project the newest eligible observation for each signal, check nested estimates and attach the corresponding quote and produce a reproducible JSON file. |
| [Paper risk checks](web/trace.mjs) | Validate the observation and quote boundary, withhold inconsistent forecasts, charge fees and bound position size by both loss cap and market depth. |
| [Browser reader](web/lab.mjs) | Render the case from static data, inspect sources, compare routes, filter reports and test hypothetical values locally. |

**Provenance.** The graph queries, event log, store and typed model structure are adapted from Asymmetric’s original Python ontology. This release narrows the domain to signals, typed links and observations. The public example adds a synthetic case, a subset rule, a stale-report policy, a static replay and a simplified paper risk model inspired by Asymmetric’s trading workflow. The repository contains no private operational records or external service connections. AI coding assistance supported the extraction, implementation, tests and documentation.

### Two kinds of links

Dependency and timing links are scenario hypotheses. Each has an illustrative strength from 0 to 100. The engine keeps simple directed paths up to five hops long and ranks them by their weakest link, then by fewest hops and finally by node IDs. Scores express neither probability nor measured causality. An absent route means that the current filter excludes it.

The subset link is a logical constraint. It always stays visible and never generates a path or a forecast. Selecting the higher threshold shows the route to its parent with the subset relationship identified separately.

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

- [15 Python tests](tests/test_replay.py) cover the saved replay, cutoff boundaries, immutable records, concurrent appends, quote boundaries, invalid inputs, graph cycles, directed queries and filters.
- [Seven JavaScript tests](tests/browser.test.mjs) check all 10,201 integer percentage pairs, every cent cap from $0 to $25, paper settlement accounting, event status partitions and every precomputed path configuration against an independent browser-side enumeration.
- [A Chrome smoke test](tests/smoke.js) checks layout across 10 widths from 320 through 1,440 pixels, replay controls, filters, alternate routes, slider reset and returning from the event log to a selected signal. It also checks paper exposure, cap adjustment, reset and both settlement outcomes.
- [An example CI workflow](docs/ci-example.yml) runs the offline checks in GitHub Actions when placed in `.github/workflows/`.

With the local server running and Chrome installed, the optional smoke test uses Playwright CLI.

```sh
npx --yes @playwright/cli -s=asymtrace open http://127.0.0.1:8000/ --browser=chrome
npx --yes @playwright/cli -s=asymtrace run-code --filename=tests/smoke.js
npx --yes @playwright/cli -s=asymtrace close
```

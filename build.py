"""Build a deterministic, offline evidence trace from a synthetic scenario."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
from pathlib import Path

import structlog

from ontology.event_log import EventLog
from ontology.graph import OntologyGraph
from ontology.models import DomainEvent, LinkType, Scenario
from ontology.store import OntologyStore

ROOT = Path(__file__).resolve().parent
CASE = ROOT / "cases/north-pier.json"
OUTPUT = ROOT / "web/case.json"


def routes(
    graph: OntologyGraph, origin: str, threshold: int, include_timing: bool
) -> dict:
    """Index every unique prefix so reviewers can inspect intermediate nodes too."""
    paths = {origin: {(origin,): 100}}
    for chain in graph.causal_chain(
        origin, min_strength=threshold, include_timing=include_timing
    ):
        for length in range(2, len(chain) + 1):
            prefix = chain[:length]
            ids = tuple(node for node, _ in prefix)
            paths.setdefault(ids[-1], {})[ids] = min(score for _, score in prefix)
    # Stronger weakest link first, then fewer hops, then stable lexical tie-break.
    return {
        target: [
            {"path": list(path), "minimum": score}
            for path, score in sorted(
                options.items(), key=lambda p: (-p[1], len(p[0]), p[0])
            )
        ]
        for target, options in sorted(paths.items())
    }


def project(store: OntologyStore, log: EventLog, sequence: int) -> dict:
    """Reconstruct the latest eligible update per signal as of a receipt boundary."""
    if not 1 <= sequence <= log.current_sequence:
        raise ValueError("Checkpoint outside the log")
    latest: dict[str, DomainEvent] = {}
    stale: list[int] = []
    for event in log.get_events_in_range(1, sequence):
        prior = latest.get(event.entity_id)
        # At equal observation times, later receipt wins deterministically.
        if prior and prior.payload.observed_at > event.payload.observed_at:
            stale.append(event.sequence_number)
        else:
            latest[event.entity_id] = event

    if len(latest) != len(store.get_nodes()):
        raise ValueError("Missing an estimate at checkpoint")
    violations = []
    for node in store.get_nodes():
        if parent := node.parent_node_id:
            gap = (
                latest[node.id].payload.probability - latest[parent].payload.probability
            )
            if gap > 0:
                violations.append({"parent": parent, "child": node.id, "points": gap})
    return {
        "sequence": sequence,
        "latest": {key: value.sequence_number for key, value in latest.items()},
        "stale": stale,
        "violations": violations,
    }


async def build(case: Scenario) -> dict:
    store = OntologyStore()
    for node in case.nodes:
        await store.add_node(node)
    for edge in case.edges:
        await store.add_hypothesis(edge)
    for node in store.get_nodes():
        if node.parent_node_id:
            link = store.get_hypothesis_between(node.parent_node_id, node.id)
            if not link or link.link_type != LinkType.SUBSET:
                raise ValueError("Missing explicit subset edge")

    graph = OntologyGraph(store)
    log = EventLog()
    for event in case.events:
        await log.append(event)

    paths = {
        kind: {str(t): routes(graph, case.origin, t, timing) for t in (0, 65, 80, 90)}
        for kind, timing in [("all", True), ("dependencies", False)]
    }
    return {
        "id": case.id,
        "origin": case.origin,
        "synthetic": True,
        "contract": case.contract.model_dump(mode="json", exclude={"quotes"}),
        "nodes": [n.model_dump(mode="json") for n in store.get_nodes()],
        "edges": [e.model_dump(mode="json") for e in store.get_hypotheses()],
        "events": [e.model_dump(mode="json") for e in log.replay_events()],
        "snapshots": [
            {**project(store, log, q.sequence), "quote": q.model_dump(mode="json")}
            for q in case.contract.quotes
        ],
        "routes": paths,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Fail if the web data is stale"
    )
    args = parser.parse_args()
    structlog.configure(
        wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING)
    )
    case = Scenario.model_validate_json(CASE.read_text(encoding="utf-8"))
    result = asyncio.run(build(case))
    body = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if OUTPUT.read_text(encoding="utf-8") != body:
            raise SystemExit("Static trace differs from replay. Run python build.py")
    else:
        OUTPUT.write_text(body, encoding="utf-8")
    print(
        f"{len(case.nodes)} signals, {len(case.edges)} links, {len(case.events)} updates"
    )
    for point in result["snapshots"]:
        print(
            f"Checkpoint {point['sequence']}: {len(point['violations'])} conflict(s), "
            f"{len(point['stale'])} stale observation(s)"
        )


if __name__ == "__main__":
    main()

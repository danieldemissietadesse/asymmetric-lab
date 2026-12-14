"""End-to-end replay, invariants and graph coverage for the synthetic case."""

import asyncio
from datetime import timedelta
import json
import logging
import unittest

from pydantic import ValidationError
import structlog

from build import CASE, OUTPUT, build, project, routes
from ontology.event_log import EventLog
from ontology.graph import OntologyGraph
from ontology.models import Hypothesis, LinkType, Scenario
from ontology.store import OntologyStore

structlog.configure(
    wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING)
)
CASE_DATA = Scenario.model_validate_json(CASE.read_text(encoding="utf-8"))


class ReplayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store = OntologyStore()
        for node in CASE_DATA.nodes:
            await self.store.add_node(node)
        for edge in CASE_DATA.edges:
            await self.store.add_hypothesis(edge)
        self.log = EventLog()
        for event in CASE_DATA.events:
            await self.log.append(event)
        self.graph = OntologyGraph(self.store)

    async def test_release_matches_replay(self):
        self.assertEqual(json.loads(OUTPUT.read_text()), await build(CASE_DATA))

    def test_replay_does_not_use_future_data(self):
        self.assertEqual(project(self.store, self.log, 7)["violations"], [])
        conflict = project(self.store, self.log, 8)
        self.assertEqual(
            conflict["violations"], [{"parent": "base", "child": "upper", "points": 13}]
        )
        self.assertEqual(conflict["stale"], [])
        late = project(self.store, self.log, 9)
        self.assertEqual(late["latest"], conflict["latest"])
        self.assertEqual(late["stale"], [9])
        self.assertEqual(late["violations"], conflict["violations"])
        corrected = project(self.store, self.log, 10)
        self.assertEqual(corrected["violations"], [])
        self.assertEqual(corrected["latest"]["upper"], 10)
        self.assertEqual(corrected["latest"]["base"], 4)
        self.assertEqual(corrected["stale"], [9])
        self.assertEqual(project(self.store, self.log, 8), conflict)

    def test_invalid_or_incomplete_checkpoints(self):
        for sequence in (-1, 0, 1, 6, 11):
            with self.assertRaises(ValueError):
                project(self.store, self.log, sequence)

    async def test_tied_observation_time_prefers_newer_receipt(self):
        e = CASE_DATA.events[-1]
        changed = e.model_copy(
            update={
                "id": "tie",
                "payload": e.payload.model_copy(update={"probability": 55}),
            }
        )
        await self.log.append(changed)
        state = project(self.store, self.log, 11)
        self.assertEqual(state["latest"]["upper"], 11)
        self.assertEqual(state["violations"], [])  # equality is valid

    def test_log_queries_are_inclusive_and_nonmutating(self):
        self.assertEqual(self.log.get_events(limit=0), [])
        self.assertEqual(len(self.log.get_events(entity_id="upper")), 3)
        self.assertEqual(len(self.log.get_events(event_type="correction")), 1)
        self.assertEqual(
            self.log.get_events(
                since=CASE_DATA.events[7].timestamp, until=CASE_DATA.events[8].timestamp
            ),
            self.log.get_events_in_range(8, 9),
        )
        self.assertEqual(self.log.replay_events(9), self.log.get_events_in_range(9, 10))
        self.assertEqual(
            self.log.get_correlation_chain("npx-close"), self.log.replay_events()
        )
        self.assertEqual(
            self.log.get_causation_chain("update-8"), self.log.replay_events(10)
        )
        self.log.get_events().clear()
        self.assertEqual(self.log.event_count(), 10)
        with self.assertRaises(ValidationError):
            self.log.get_events()[0].payload.probability = 1

    async def test_invalid_appends_are_atomic(self):
        last = CASE_DATA.events[-1]
        invalid = [
            last,
            self.log.replay_events()[0],
            last.model_copy(update={"id": "unknown", "causation_id": "absent"}),
            CASE_DATA.events[0].model_copy(update={"id": "regress"}),
        ]
        for event in invalid:
            with self.assertRaises(ValueError):
                await self.log.append(event)
        self.assertEqual(self.log.current_sequence, 10)
        self.assertEqual(self.log.event_count(), 10)

    async def test_concurrent_appends_have_unique_monotone_sequences(self):
        log = EventLog()
        event = CASE_DATA.events[0]
        await asyncio.gather(
            *(
                log.append(event.model_copy(update={"id": f"item-{i}"}))
                for i in range(50)
            )
        )
        self.assertEqual(
            [e.sequence_number for e in log.replay_events()], list(range(1, 51))
        )
        self.assertEqual(event.sequence_number, 0)

    def test_routes_are_directed_scored_and_subset_free(self):
        index = routes(self.graph, "demand", 0, True)
        self.assertEqual([r["minimum"] for r in index["rally"]], [72, 63, 58])
        self.assertEqual(
            index["rally"][0]["path"], ["demand", "outlook", "base", "rally"]
        )
        self.assertNotIn("upper", index)
        self.assertEqual(self.graph.causal_chain("rally"), [])
        self.assertEqual(
            [r["minimum"] for r in routes(self.graph, "demand", 0, False)["rally"]],
            [72],
        )
        self.assertNotIn("rally", routes(self.graph, "demand", 80, True))
        self.assertEqual(len(routes(self.graph, "demand", 63, True)["base"]), 2)
        self.assertEqual(len(routes(self.graph, "demand", 64, True)["base"]), 1)

    async def test_cycle_guard_and_depth_limit(self):
        await self.store.add_hypothesis(
            Hypothesis(
                id="reverse",
                from_node_id="rally",
                to_node_id="demand",
                link_type=LinkType.CAUSAL,
                composite_strength=70,
                rationale="Test cycle",
            )
        )
        for depth in [1, 2, 3, 5, 10]:
            for path in self.graph.causal_chain("demand", max_depth=depth):
                self.assertLessEqual(len(path), depth + 1)
                self.assertEqual(len(path), len(set(k for k, _ in path)))
        self.assertEqual(self.graph.causal_chain("demand", max_depth=0), [])

    def test_structural_queries(self):
        self.assertEqual(len(self.graph.connected_components()), 1)
        self.assertEqual(self.graph.orphan_nodes(), [])
        self.assertEqual(self.graph.hub_nodes(1)[0][0].id, "base")
        self.assertAlmostEqual(self.graph.hypothesis_density(), 8 / 42)
        self.assertEqual(len(self.graph.shortest_path("rally", "demand")), 4)
        self.assertIsNone(self.graph.shortest_path("rally", "upper", [LinkType.CAUSAL]))
        self.assertIsNone(self.graph.shortest_path("bad", "bad"))
        self.assertEqual(self.graph.shortest_path("base", "base"), ["base"])
        self.assertEqual(len(self.graph.incoming("base")), 2)
        self.assertEqual(len(self.graph.neighbors("demand", min_strength=90)), 1)

    async def test_store_guards_and_callbacks(self):
        called = []

        async def record(name, data):
            called.append((name, data["node_id"]))

        self.store.on("node.added", record)
        island = CASE_DATA.nodes[0].model_copy(update={"id": "island"})
        await self.store.add_node(island)
        with self.assertRaises(ValueError):
            await self.store.add_node(island)
        self.assertEqual(called, [("node.added", "island")])
        self.assertEqual(self.graph.orphan_nodes(), [island])
        self.assertEqual(len(self.graph.connected_components()), 2)
        for updates in [{}, {"id": "repeat"}, {"to_node_id": "ghost"}]:
            with self.assertRaises(ValueError):
                await self.store.add_hypothesis(
                    CASE_DATA.edges[0].model_copy(update=updates)
                )
        with self.assertRaises(ValueError):
            await self.store.add_hypothesis(
                Hypothesis(
                    id="bad",
                    from_node_id="demand",
                    to_node_id="upper",
                    link_type="subset",
                    rationale="wrong parent",
                )
            )
        self.assertEqual(len(self.store.get_hypotheses()), 8)

    async def test_reject_partial_topology(self):
        edges = tuple(e for e in CASE_DATA.edges if e.link_type != LinkType.SUBSET)
        with self.assertRaisesRegex(ValueError, "Missing explicit subset"):
            await build(CASE_DATA.model_copy(update={"edges": edges}))

    def test_strict_schema(self):
        for value in [-1, 101, 0.5, True, "7"]:
            raw = CASE_DATA.model_dump()
            raw["events"][0]["payload"]["probability"] = value
            with self.assertRaises(ValidationError):
                Scenario.model_validate(raw)
        raw = CASE_DATA.model_dump()
        raw["events"][0]["payload"]["observed_at"] += timedelta(minutes=1)
        with self.assertRaises(ValidationError):
            Scenario.model_validate(raw)
        raw = CASE_DATA.model_dump()
        raw["nodes"][0]["unknown"] = "ignored?"
        with self.assertRaises(ValidationError):
            Scenario.model_validate(raw)
        raw = CASE_DATA.model_dump()
        raw["events"][0]["correlation_id"] = "other"
        with self.assertRaises(ValidationError):
            Scenario.model_validate(raw)

    def test_quotes_follow_checkpoint_boundaries(self):
        replay = json.loads(OUTPUT.read_text())
        self.assertNotIn("quotes", replay["contract"])
        for point, quote in zip(
            replay["snapshots"], CASE_DATA.contract.quotes, strict=True
        ):
            self.assertEqual(point["sequence"], point["quote"]["sequence"])
            self.assertEqual(point["quote"], quote.model_dump())

    def test_invalid_contracts(self):
        for key, bad in [
            ("signal", "absent"),
            ("signal", "base"),
            ("fee_cents", -1),
            ("default_cap_cents", 124),
            ("settlement", CASE_DATA.events[-1].timestamp),
            ("quotes", ()),
            ("minimum_edge_cents", 0.5),
        ]:
            raw = CASE_DATA.model_dump()
            raw["contract"][key] = bad
            with self.subTest(field=key, value=bad), self.assertRaises(ValidationError):
                Scenario.model_validate(raw)
        for key, bad in [
            ("sequence", 8),
            ("available", -1),
            ("ask_cents", 0),
            ("ask_cents", 100),
            ("ask_cents", True),
        ]:
            raw = CASE_DATA.model_dump()
            raw["contract"]["quotes"][0][key] = bad
            with self.subTest(field=key, value=bad), self.assertRaises(ValidationError):
                Scenario.model_validate(raw)

"""Observable in-memory topology store from the Asymmetric ontology."""

from __future__ import annotations

import asyncio
from typing import Optional

import structlog

from .models import Hypothesis, LinkType, SignalNode

logger = structlog.get_logger()


class OntologyStore:
    """An append-only topology for a single replay. Observations live in EventLog."""

    def __init__(self) -> None:
        # Primary collections (keyed by ID)
        self._nodes: dict[str, SignalNode] = {}
        self._hypotheses: dict[str, Hypothesis] = {}
        self._lock = asyncio.Lock()

        self._listeners: dict[str, list] = {}

    def on(self, event: str, callback) -> None:
        """Register a callback for an event type."""
        self._listeners.setdefault(event, []).append(callback)

    async def _emit(self, event: str, data: dict) -> None:
        """Emit an event to all registered listeners."""
        for cb in self._listeners.get(event, []):
            try:
                result = cb(event, data)
                if asyncio.iscoroutine(result):
                    await result
            except Exception:
                logger.exception("event_listener_error", topic=event)

    # -------------------------------------------------------------------
    # Node operations
    # -------------------------------------------------------------------

    async def add_node(self, node: SignalNode) -> SignalNode:
        """Add a signal node to the ontology."""
        async with self._lock:
            if node.id in self._nodes:
                raise ValueError("Duplicate node ID")
            if node.parent_node_id and node.parent_node_id not in self._nodes:
                raise ValueError("Add the parent before its children")
            self._nodes[node.id] = node
        await self._emit("node.added", {"node_id": node.id, "title": node.title})
        logger.info("node_added", node_id=node.id, title=node.title)
        return node

    def get_node(self, node_id: str) -> Optional[SignalNode]:
        """Get a node by ID (read-only, no lock needed)."""
        return self._nodes.get(node_id)

    def get_nodes(self) -> list[SignalNode]:
        """Get all nodes."""
        return list(self._nodes.values())

    def get_children(self, parent_node_id: str) -> list[SignalNode]:
        """Get child nodes of a parent."""
        return [n for n in self._nodes.values() if n.parent_node_id == parent_node_id]

    async def add_hypothesis(self, hypothesis: Hypothesis) -> Hypothesis:
        """Add a causal hypothesis to the ontology."""
        async with self._lock:
            source, target = hypothesis.from_node_id, hypothesis.to_node_id
            if source not in self._nodes or target not in self._nodes:
                raise ValueError("Missing edge endpoint")
            if hypothesis.id in self._hypotheses or self.get_hypothesis_between(
                source, target
            ):
                raise ValueError("Duplicate edge")
            if hypothesis.link_type == LinkType.SUBSET:
                if self._nodes[target].parent_node_id != source:
                    raise ValueError(
                        "Subset edge must connect a parent to its own child"
                    )
            self._hypotheses[hypothesis.id] = hypothesis
        await self._emit(
            "hypothesis.added",
            {
                "hypothesis_id": hypothesis.id,
                "from": hypothesis.from_node_id,
                "to": hypothesis.to_node_id,
                "type": hypothesis.link_type.value,
            },
        )
        logger.info(
            "hypothesis_added",
            id=hypothesis.id,
            link_type=hypothesis.link_type.value,
            strength=hypothesis.composite_strength,
        )
        return hypothesis

    def get_hypothesis(self, hypothesis_id: str) -> Optional[Hypothesis]:
        return self._hypotheses.get(hypothesis_id)

    def get_hypotheses(self) -> list[Hypothesis]:
        return list(self._hypotheses.values())

    def get_hypotheses_for_node(self, node_id: str) -> list[Hypothesis]:
        """Get all hypotheses where node is either source or target."""
        return [
            h
            for h in self._hypotheses.values()
            if h.from_node_id == node_id or h.to_node_id == node_id
        ]

    def get_hypotheses_by_type(self, link_type: LinkType) -> list[Hypothesis]:
        return [h for h in self._hypotheses.values() if h.link_type == link_type]

    def get_hypothesis_between(self, from_id: str, to_id: str) -> Optional[Hypothesis]:
        """Get hypothesis between two specific nodes (directional)."""
        for h in self._hypotheses.values():
            if h.from_node_id == from_id and h.to_node_id == to_id:
                return h
        return None

"""
Graph operations on the ontology.

Provides traversal, pathfinding, and structural analysis over the
signal nodes and proposed dependencies. Operates read-only on the OntologyStore.
"""

from __future__ import annotations

from collections import deque
from typing import Optional

from .models import Hypothesis, LinkType, SignalNode
from .store import OntologyStore


class OntologyGraph:
    """
    Read-only graph operations over the ontology store.

    Usage:
        graph = OntologyGraph(store)
        neighbors = graph.neighbors("node_123")
        path = graph.shortest_path("node_a", "node_b")
    """

    def __init__(self, store: OntologyStore) -> None:
        self._store = store

    # -------------------------------------------------------------------
    # Basic queries
    # -------------------------------------------------------------------

    def neighbors(
        self,
        node_id: str,
        link_types: Optional[list[LinkType]] = None,
        min_strength: float = 0.0,
    ) -> list[tuple[SignalNode, Hypothesis]]:
        """
        Get all neighbors of a node with their connecting hypotheses.
        Optionally filter by link type and minimum composite strength.
        """
        results = []
        for hyp in self._store.get_hypotheses_for_node(node_id):
            if link_types and hyp.link_type not in link_types:
                continue
            if (
                hyp.composite_strength is not None
                and hyp.composite_strength < min_strength
            ):
                continue

            # Determine the neighbor (other end of the hypothesis)
            neighbor_id = (
                hyp.to_node_id if hyp.from_node_id == node_id else hyp.from_node_id
            )
            neighbor = self._store.get_node(neighbor_id)
            if neighbor:
                results.append((neighbor, hyp))
        return results

    def outgoing(
        self,
        node_id: str,
        link_types: Optional[list[LinkType]] = None,
    ) -> list[tuple[SignalNode, Hypothesis]]:
        """Get nodes downstream from this node (outgoing edges only)."""
        results = []
        for hyp in self._store.get_hypotheses():
            if hyp.from_node_id != node_id:
                continue
            if link_types and hyp.link_type not in link_types:
                continue
            target = self._store.get_node(hyp.to_node_id)
            if target:
                results.append((target, hyp))
        return results

    def incoming(
        self,
        node_id: str,
        link_types: Optional[list[LinkType]] = None,
    ) -> list[tuple[SignalNode, Hypothesis]]:
        """Get nodes that point to this node (incoming edges only)."""
        results = []
        for hyp in self._store.get_hypotheses():
            if hyp.to_node_id != node_id:
                continue
            if link_types and hyp.link_type not in link_types:
                continue
            source = self._store.get_node(hyp.from_node_id)
            if source:
                results.append((source, hyp))
        return results

    # -------------------------------------------------------------------
    # Pathfinding
    # -------------------------------------------------------------------

    def shortest_path(
        self,
        from_id: str,
        to_id: str,
        link_types: Optional[list[LinkType]] = None,
    ) -> Optional[list[str]]:
        """
        Undirected BFS shortest path between two nodes.
        Returns list of node IDs from source to target, or None if no path.
        """
        if not self._store.get_node(from_id) or not self._store.get_node(to_id):
            return None
        if from_id == to_id:
            return [from_id]

        visited = {from_id}
        queue: deque[list[str]] = deque([[from_id]])

        while queue:
            path = queue.popleft()
            current = path[-1]

            for neighbor, _ in self.neighbors(current, link_types=link_types):
                if neighbor.id in visited:
                    continue
                new_path = path + [neighbor.id]
                if neighbor.id == to_id:
                    return new_path
                visited.add(neighbor.id)
                queue.append(new_path)

        return None

    def causal_chain(
        self,
        source_id: str,
        max_depth: int = 5,
        min_strength: float = 0.0,
        include_timing: bool = True,
    ) -> list[list[tuple[str, float]]]:
        """
        Find all causal chains emanating from a source node.
        Returns paths as lists of (node_id, composite_strength) tuples.

        Excludes subset links. Follows dependencies and optionally timing links.
        """
        causal_types = [LinkType.CAUSAL]
        if include_timing:
            causal_types.append(LinkType.TEMPORAL_LEAD)
        chains: list[list[tuple[str, float]]] = []

        def _dfs(
            current: str,
            path: list[tuple[str, float]],
            visited: set[str],
            depth: int,
        ) -> None:
            if depth >= max_depth:
                if len(path) > 1:
                    chains.append(path.copy())
                return

            outgoing = self.outgoing(current, link_types=causal_types)
            has_continuation = False

            for neighbor, hyp in outgoing:
                if neighbor.id in visited:
                    continue
                if (
                    hyp.composite_strength is None
                    or hyp.composite_strength < min_strength
                ):
                    continue
                has_continuation = True
                visited.add(neighbor.id)
                path.append((neighbor.id, hyp.composite_strength))
                _dfs(neighbor.id, path, visited, depth + 1)
                path.pop()
                visited.discard(neighbor.id)

            if not has_continuation and len(path) > 1:
                chains.append(path.copy())

        _dfs(source_id, [(source_id, 100)], {source_id}, 0)
        return chains

    # -------------------------------------------------------------------
    # Structural analysis
    # -------------------------------------------------------------------

    def connected_components(self) -> list[set[str]]:
        """Find connected components in the graph (ignoring edge direction)."""
        all_nodes = {n.id for n in self._store.get_nodes()}
        visited: set[str] = set()
        components: list[set[str]] = []

        for node_id in all_nodes:
            if node_id in visited:
                continue
            component: set[str] = set()
            queue = deque([node_id])
            while queue:
                current = queue.popleft()
                if current in visited:
                    continue
                visited.add(current)
                component.add(current)
                for neighbor, _ in self.neighbors(current):
                    if neighbor.id not in visited:
                        queue.append(neighbor.id)
            if component:
                components.append(component)

        return components

    def hub_nodes(self, top_k: int = 10) -> list[tuple[SignalNode, int]]:
        """Find nodes with the most connections (highest degree)."""
        degree_map: dict[str, int] = {}
        for hyp in self._store.get_hypotheses():
            degree_map[hyp.from_node_id] = degree_map.get(hyp.from_node_id, 0) + 1
            degree_map[hyp.to_node_id] = degree_map.get(hyp.to_node_id, 0) + 1

        sorted_ids = sorted(degree_map.items(), key=lambda x: x[1], reverse=True)[
            :top_k
        ]
        results = []
        for node_id, degree in sorted_ids:
            node = self._store.get_node(node_id)
            if node:
                results.append((node, degree))
        return results

    def orphan_nodes(self) -> list[SignalNode]:
        """Find nodes with no connections (potential link discovery targets)."""
        connected = set()
        for hyp in self._store.get_hypotheses():
            connected.add(hyp.from_node_id)
            connected.add(hyp.to_node_id)
        return [n for n in self._store.get_nodes() if n.id not in connected]

    def hypothesis_density(self) -> float:
        """
        Graph density: ratio of actual edges to possible edges.
        A fully connected graph has density 1.0.
        """
        n = len(self._store.get_nodes())
        if n < 2:
            return 0.0
        max_edges = n * (n - 1)  # directed graph
        actual_edges = len(self._store.get_hypotheses())
        return actual_edges / max_edges

    def siblings(self, node_id: str) -> list[SignalNode]:
        """Get nodes that share the same parent."""
        node = self._store.get_node(node_id)
        if node is None or node.parent_node_id is None:
            return []
        return [
            n for n in self._store.get_children(node.parent_node_id) if n.id != node_id
        ]

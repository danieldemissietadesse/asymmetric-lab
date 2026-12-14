"""Asymmetric record types specialized for a single, synthetic event-contract replay."""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator


ID = Annotated[str, Field(pattern=r"^[a-z][a-z0-9-]{0,48}$")]
Percent = Annotated[int, Field(strict=True, ge=0, le=100)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_min_length=1)


class LinkType(str, Enum):
    """The annotations describe scenario assumptions, without statistical estimates."""

    CAUSAL = "dependency"
    TEMPORAL_LEAD = "timing"
    SUBSET = "subset"


class SignalNode(Record):
    id: ID
    title: str
    description: str
    parent_node_id: ID | None = None
    # Coordinates on a small layout grid, separate from the graph's topology.
    column: int = Field(ge=0, le=3)
    row: int = Field(ge=0, le=2)


class Hypothesis(Record):
    id: ID
    from_node_id: ID
    to_node_id: ID
    link_type: LinkType
    rationale: str
    composite_strength: int | None = Field(default=None, ge=0, le=100, strict=True)

    @model_validator(mode="after")
    def validate_type(self) -> Hypothesis:
        if self.from_node_id == self.to_node_id:
            raise ValueError("An edge requires two distinct nodes")
        if (self.link_type == LinkType.SUBSET) != (self.composite_strength is None):
            raise ValueError("Only a logical subset must omit the illustrative score")
        return self


class Observation(Record):
    observed_at: AwareDatetime
    probability: Percent
    source: str
    note: str


class DomainEvent(Record):
    """An immutable signal update. Receipt order and observation time can diverge."""

    id: ID
    sequence_number: int = Field(default=0, ge=0)
    timestamp: AwareDatetime
    event_type: Literal["estimate", "correction"] = "estimate"
    entity_id: ID
    payload: Observation
    causation_id: ID | None = None
    correlation_id: ID

    @model_validator(mode="after")
    def validate_times(self) -> DomainEvent:
        if self.payload.observed_at > self.timestamp:
            raise ValueError("Observation cannot follow receipt")
        return self


class Quote(Record):
    sequence: int = Field(strict=True, gt=0)
    ask_cents: int = Field(strict=True, ge=1, le=99)
    available: int = Field(strict=True, ge=0, le=10000)


class PaperContract(Record):
    signal: ID
    settlement: AwareDatetime
    fee_cents: int = Field(strict=True, ge=0, le=99)
    minimum_edge_cents: Percent
    default_cap_cents: int = Field(strict=True, ge=0, le=2500, multiple_of=25)
    quotes: tuple[Quote, ...]


class Scenario(Record):
    contract: PaperContract
    id: ID
    origin: ID
    nodes: tuple[SignalNode, ...]
    edges: tuple[Hypothesis, ...]
    events: tuple[DomainEvent, ...]
    checkpoints: tuple[int, ...]

    @model_validator(mode="after")
    def check_identity(self) -> Scenario:
        ids = {n.id for n in self.nodes}
        if self.origin not in ids or len(ids) != len(self.nodes):
            raise ValueError("Need unique nodes and a valid origin")
        if len({(n.column, n.row) for n in self.nodes}) != len(ids):
            raise ValueError("Node positions must be unique")
        if any(
            e.correlation_id != self.id or e.entity_id not in ids for e in self.events
        ):
            raise ValueError("Every estimate must reference this case and a known node")
        if not self.checkpoints or self.checkpoints != tuple(
            sorted(set(self.checkpoints))
        ):
            raise ValueError("Checkpoints must increase strictly")
        if self.checkpoints[0] < 1 or self.checkpoints[-1] != len(self.events):
            raise ValueError("Checkpoints must cover the complete log")
        if tuple(q.sequence for q in self.contract.quotes) != self.checkpoints:
            raise ValueError("Require one contemporaneous quote per checkpoint")
        if self.contract.signal not in {n.id for n in self.nodes if n.parent_node_id}:
            raise ValueError("The contract must reference a nested signal")
        if any(event.timestamp >= self.contract.settlement for event in self.events):
            raise ValueError("Replay must end before settlement")
        return self

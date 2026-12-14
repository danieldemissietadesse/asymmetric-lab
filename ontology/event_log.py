"""Process-local append and replay adapted from Asymmetric's EventLog."""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Optional

from .models import DomainEvent


class EventLog:
    """Order by ingestion, even if the underlying observation arrives late."""

    def __init__(self) -> None:
        self._events: list[DomainEvent] = []
        self._ids: set[str] = set()
        self._lock = asyncio.Lock()

    async def append(self, event: DomainEvent) -> DomainEvent:
        async with self._lock:
            if event.id in self._ids or event.sequence_number:
                raise ValueError("Event already recorded")
            if event.causation_id and event.causation_id not in self._ids:
                raise ValueError("Unknown prior event")
            if self._events and event.timestamp < self._events[-1].timestamp:
                raise ValueError("Receipt times must be nondecreasing")
            event = event.model_copy(
                update={"sequence_number": self.current_sequence + 1}
            )
            self._events.append(event)
            self._ids.add(event.id)
            return event

    def get_events(
        self,
        since: Optional[datetime] = None,
        until: Optional[datetime] = None,
        event_type: Optional[str] = None,
        entity_id: Optional[str] = None,
        limit: int = 1000,
    ) -> list[DomainEvent]:
        """Query events with optional filters."""
        results = self._events

        if since:
            results = [e for e in results if e.timestamp >= since]
        if until:
            results = [e for e in results if e.timestamp <= until]
        if event_type:
            results = [e for e in results if e.event_type == event_type]
        if entity_id:
            results = [e for e in results if e.entity_id == entity_id]

        return results[-limit:] if limit > 0 else []

    def replay_events(self, from_sequence: int = 0) -> list[DomainEvent]:
        """Replay all events from a given sequence number."""
        return [e for e in self._events if e.sequence_number >= from_sequence]

    def get_events_in_range(self, start: int, end: int) -> list[DomainEvent]:
        """Get events in a sequence number range (inclusive)."""
        return [e for e in self._events if start <= e.sequence_number <= end]

    def event_count(self) -> int:
        """Total number of events in the log."""
        return len(self._events)

    @property
    def current_sequence(self) -> int:
        """Current sequence number (last assigned)."""
        return len(self._events)

    def get_correlation_chain(self, correlation_id: str) -> list[DomainEvent]:
        """Get all events with the same correlation ID."""
        return [e for e in self._events if e.correlation_id == correlation_id]

    def get_causation_chain(self, event_id: str) -> list[DomainEvent]:
        """Get all events caused by a given event (direct children only)."""
        return [e for e in self._events if e.causation_id == event_id]

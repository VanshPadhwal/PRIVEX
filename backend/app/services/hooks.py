"""Post-change processing, run after every successful write (the server equivalent of ``finalize``).

Time-based lifecycle runs first; risk reconciliation is added in Phase 5.
"""

from __future__ import annotations

from collections.abc import Callable

from sqlalchemy.orm import Session

from app.services import lifecycle

_extra: list[Callable[[Session], int]] = []


def register(fn: Callable[[Session], int]) -> None:
    if fn not in _extra:
        _extra.append(fn)


def after_change(db: Session) -> None:
    lifecycle.process_time(db)
    for fn in _extra:
        fn(db)
    db.commit()

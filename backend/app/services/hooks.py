"""Post-change processing, run after every successful write (the server equivalent of ``finalize``).

Time-based lifecycle runs first, then risk reconciliation (new / auto-resolved / reopened findings).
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
    from app.services.risk import reconcile_hook

    lifecycle.process_time(db)
    reconcile_hook(db)
    for fn in _extra:
        fn(db)
    db.commit()

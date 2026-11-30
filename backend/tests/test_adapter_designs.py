"""The capability matrix must not overstate what is implemented (no database needed)."""

from __future__ import annotations

import re
from pathlib import Path

from app.adapters.base import CAPABILITIES
from app.services.connectors import ADAPTERS

DESIGNS = Path(__file__).resolve().parents[2] / "docs" / "ADAPTER_DESIGNS.md"
PRIVILEGES = {"SELECT", "INSERT", "UPDATE", "DELETE", "ALTER", "CREATE", "DROP", "EXECUTE", "ADMIN"}


def _anchors(markdown: str) -> set[str]:
    """GitHub-style heading anchors."""
    out = set()
    for line in markdown.splitlines():
        if line.startswith("#"):
            text = line.lstrip("#").strip().lower()
            out.add(re.sub(r"[^\w\- ]", "", text).replace(" ", "-"))
    return out


def test_only_implemented_engines_have_adapters():
    implemented = {e for e, c in CAPABILITIES.items() if c["status"] == "implemented"}
    assert implemented == set(ADAPTERS) == {"PostgreSQL"}


def test_designed_engines_are_labelled_and_documented():
    anchors = _anchors(DESIGNS.read_text(encoding="utf-8"))
    for engine, cap in CAPABILITIES.items():
        if engine in ADAPTERS:
            continue
        assert cap["status"] == "designed, not implemented", engine
        assert "privileges" not in cap, f"{engine} must not advertise implemented privileges"
        assert cap["design"].split("#", 1)[1] in anchors, f"{engine} design link is broken"
        # every PRIVEX privilege is either planned or explicitly unsupported
        assert set(cap["planned_privileges"]) | set(cap["planned_unsupported"]) == PRIVILEGES, engine
        assert not set(cap["planned_privileges"]) & set(cap["planned_unsupported"]), engine

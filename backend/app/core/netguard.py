"""Network rules for connector destinations (server-side request forgery protection).

This module classifies addresses; ``app/services/destinations.py`` decides whether an organisation
has approved a destination. Rules:

* **Hard block**, whatever any tenant approves:
  - loopback (unless ``PRIVEX_CONNECTOR_ALLOW_LOOPBACK_FOR_TESTS``, refused in production);
  - link-local (including cloud metadata ``169.254.169.254``), multicast, unspecified, reserved and
    broadcast addresses;
  - metadata endpoints outside link-local (``fd00:ec2::254``, ``100.100.100.200``, ``168.63.129.16``);
  - PRIVEX's own database endpoints (automatic) and ``PRIVEX_INFRASTRUCTURE_NETWORKS``.
* **Private** addresses (RFC 1918, ULA, shared ``100.64.0.0/10``, and loopback in test mode) may be
  used only inside ``PRIVEX_CONNECTOR_PRIVATE_NETWORKS`` (the operator's ceiling) **and** with an
  organisation approval.
* **Public** addresses need an organisation approval.

Resolution is fresh on every connection attempt; the vetted IP is then pinned for the driver.
"""

from __future__ import annotations

import ipaddress
import re
import socket
from functools import lru_cache

from sqlalchemy.engine import make_url

from app.core.config import get_settings

IP = ipaddress.IPv4Address | ipaddress.IPv6Address
NET = ipaddress.IPv4Network | ipaddress.IPv6Network
SHARED = ipaddress.ip_network("100.64.0.0/10")
METADATA = frozenset(ipaddress.ip_address(a) for a in ("fd00:ec2::254", "100.100.100.200", "168.63.129.16"))
HOSTNAME = re.compile(r"^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$")


class DestinationError(Exception):
    """A destination is not usable. ``code`` is the API error code; ``details`` explains it."""

    def __init__(self, code: str, message: str, **details: object):
        super().__init__(message)
        self.code = code
        self.details = details


def to_ip(text: str) -> IP:
    addr = ipaddress.ip_address(text.split("%")[0])
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        return addr.ipv4_mapped
    return addr


def literal_ip(host: str) -> IP | None:
    try:
        return to_ip(host)
    except ValueError:
        return None


def normalise_host(host: str) -> str:
    """Lower-case, strip a trailing dot and brackets, IDNA-encode; IP literals in canonical form."""
    h = host.strip().rstrip(".").lower()
    if h.startswith("[") and h.endswith("]"):
        h = h[1:-1]
    lit = literal_ip(h)
    if lit is not None:
        return str(lit)
    try:
        h = h.encode("idna").decode("ascii")
    except UnicodeError:
        raise DestinationError("destination_invalid", f"{host!r} is not a valid host name.") from None
    if not HOSTNAME.match(h):
        raise DestinationError("destination_invalid", f"{host!r} is not a valid host name.")
    return h


def resolve(host: str, port: int) -> list[IP]:
    """All addresses a name resolves to right now (no caching across attempts)."""
    lit = literal_ip(host)
    if lit is not None:
        return [lit]
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise DestinationError("destination_unresolvable", f"The host name {host!r} could not be resolved.") from None
    out = sorted({to_ip(str(i[4][0])) for i in infos}, key=lambda a: (a.version, int(a)))
    if not out:
        raise DestinationError("destination_unresolvable", f"The host name {host!r} could not be resolved.")
    return out


def _nets(values: list[str]) -> list[NET]:
    return [ipaddress.ip_network(v, strict=False) for v in values]


@lru_cache
def _self_endpoints() -> frozenset[tuple[str, int]]:
    s = get_settings()
    out: set[tuple[str, int]] = set()
    for secret in (s.database_url, s.migration_database_url):
        if not secret:
            continue
        url = make_url(secret.get_secret_value())
        if not url.host:
            continue
        port = url.port or 5432
        try:
            for ip in resolve(url.host, port):
                out.add((str(ip), port))
        except DestinationError:
            continue
    return frozenset(out)


def is_private(addr: IP) -> bool:
    if addr.is_loopback:
        return get_settings().connector_allow_loopback_for_tests
    return addr.is_private or (addr.version == 4 and addr in SHARED)


def block_reason(addr: IP, port: int) -> str | None:
    """Category of a hard block, or None. No tenant approval overrides these."""
    s = get_settings()
    own = _self_endpoints()
    own_loopback_ports = {p for ip, p in own if ipaddress.ip_address(ip).is_loopback}
    if (str(addr), port) in own or (addr.is_loopback and port in own_loopback_ports):
        return "infrastructure"
    if any(addr in n for n in _nets(s.infrastructure_networks)):
        return "infrastructure"
    if addr in METADATA or str(addr) == "169.254.169.254":
        return "metadata"
    if addr.is_loopback:
        return None if s.connector_allow_loopback_for_tests else "loopback"
    if addr.is_link_local:
        return "link_local"
    if addr.is_multicast:
        return "multicast"
    if addr.is_unspecified:
        return "unspecified"
    if addr.version == 4 and addr == ipaddress.IPv4Address("255.255.255.255"):
        return "broadcast"
    if addr.is_reserved:
        return "reserved"
    return None


def in_private_ceiling(addr: IP) -> bool:
    return any(addr in n for n in _nets(get_settings().connector_private_networks))


def network_in_private_ceiling(net: NET) -> bool:
    return any(net.version == c.version and net.subnet_of(c) for c in _nets(get_settings().connector_private_networks))  # type: ignore[arg-type]


def reset_cache() -> None:
    _self_endpoints.cache_clear()

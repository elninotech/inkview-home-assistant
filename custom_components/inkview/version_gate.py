"""Minimum-version gate: when the server needs a newer integration, answer 426
and raise a Repairs issue. Only checked after auth, so only the server can trip it."""
from __future__ import annotations

import logging
import re
from typing import Any

from aiohttp import web
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from .const import (
    DATA_UPDATE_REQUIRED,
    DOMAIN,
    HEADER_MIN_VERSION,
    ISSUE_UPDATE_REQUIRED,
    UPDATE_URL,
    VERSION,
)

_LOGGER = logging.getLogger(__name__)

_VERSION_RE = re.compile(r"\d{1,6}(?:\.\d{1,6}){0,2}")


def parse_version(raw: Any) -> tuple[int, int, int] | None:
    """`1`, `1.2` or `1.2.3` → (1, 2, 3)-style tuple; anything else → None."""
    if not isinstance(raw, str) or not _VERSION_RE.fullmatch(raw.strip()):
        return None
    parts = [int(p) for p in raw.strip().split(".")] + [0, 0]
    return parts[0], parts[1], parts[2]


def update_required(hass: HomeAssistant) -> dict[str, str] | None:
    """The last minimum the server asked for, if this version is below it."""
    return hass.data.get(DOMAIN, {}).get(DATA_UPDATE_REQUIRED)


def check_min_version(
    hass: HomeAssistant, request: web.Request
) -> web.Response | None:
    """None to carry on, else a 426. No header changes nothing."""
    raw = request.headers.get(HEADER_MIN_VERSION)
    if raw is None:
        return None
    minimum = parse_version(raw)
    if minimum is None:
        _LOGGER.debug("ignoring malformed %s header", HEADER_MIN_VERSION)
        return None

    data = hass.data.setdefault(DOMAIN, {})
    current = parse_version(VERSION)
    if current is not None and current >= minimum:
        if data.pop(DATA_UPDATE_REQUIRED, None) is not None:
            ir.async_delete_issue(hass, DOMAIN, ISSUE_UPDATE_REQUIRED)
        return None

    min_version = ".".join(str(p) for p in minimum)
    info = {"version": VERSION, "min_version": min_version}
    if data.get(DATA_UPDATE_REQUIRED) != info:
        _LOGGER.warning(
            "InkView needs integration %s or newer (installed: %s); "
            "it stops sharing data until it is updated",
            min_version,
            VERSION,
        )
        data[DATA_UPDATE_REQUIRED] = info
        ir.async_create_issue(
            hass,
            DOMAIN,
            ISSUE_UPDATE_REQUIRED,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key=ISSUE_UPDATE_REQUIRED,
            translation_placeholders=info,
            learn_more_url=UPDATE_URL,
        )
    return web.json_response({"error": "upgrade_required", **info}, status=426)

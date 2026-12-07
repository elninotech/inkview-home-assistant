"""WebSocket commands for the sidebar panel. `credentials` returns the shared
secret, so it is admin-only."""
from __future__ import annotations

import logging
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import CONF_LINK_EXPIRES_AT, DATA_SESSIONS, DOMAIN
from .link import ha_url
from .version_gate import update_required

_LOGGER = logging.getLogger(__name__)

WS_TYPE_CREDENTIALS = f"{DOMAIN}/credentials"


@callback
def _credentials_payload(hass: HomeAssistant) -> dict[str, Any]:
    sessions = hass.data.get(DOMAIN, {}).get(DATA_SESSIONS, {})
    out: list[dict[str, Any]] = []
    for instance_id, session in sessions.items():
        entry = hass.config_entries.async_get_entry(session.get("entry_id"))
        secret: bytes = session.get("secret", b"")
        out.append(
            {
                "instance_id": instance_id,
                # Live secret: reflects rotation without a reload.
                "secret": secret.hex(),
                "title": (entry.title if entry else None) or "InkView",
                "entry_id": session.get("entry_id"),
                "link_expires_at": session.get(CONF_LINK_EXPIRES_AT),
            }
        )
    return {
        "sessions": out,
        "ha_url": ha_url(hass),
        "update_required": update_required(hass),
    }


@websocket_api.websocket_command(
    {vol.Required("type"): WS_TYPE_CREDENTIALS}
)
@websocket_api.require_admin
@callback
def websocket_credentials(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict,
) -> None:
    connection.send_result(msg["id"], _credentials_payload(hass))


@callback
def async_register_ws(hass: HomeAssistant) -> None:
    """Not idempotent; the caller gates on a hass.data flag."""
    websocket_api.async_register_command(hass, websocket_credentials)

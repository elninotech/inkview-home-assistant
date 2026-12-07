"""InkView panel at /inkview; the sidebar option only hides its sidebar entry."""
from __future__ import annotations

import hashlib
import logging
import re
from pathlib import Path

from homeassistant.components import frontend
from homeassistant.core import HomeAssistant

from .const import (
    DATA_FRONTEND_URL,
    DATA_PANEL_IN_SIDEBAR,
    DATA_PANEL_REGISTERED,
    DOMAIN,
    PANEL_ICON,
    PANEL_MODULE_URL,
    PANEL_TITLE,
    PANEL_URL_PATH,
    VERSION,
)

_LOGGER = logging.getLogger(__name__)

_MODULE_FILE = Path(__file__).parent / "public" / "panel" / "inkview-panel.js"


def _fingerprinted_url() -> str:
    """Blocking. Hash of the file, so browsers never serve a stale cached copy."""
    try:
        digest = hashlib.sha256(_MODULE_FILE.read_bytes()).hexdigest()[:12]
    except OSError:
        return f"{PANEL_MODULE_URL}?v={VERSION}"
    return f"{PANEL_MODULE_URL}?v={digest}"


async def async_load_frontend_url(hass: HomeAssistant) -> None:
    """Once per HA run, before the panel is registered."""
    data = hass.data.setdefault(DOMAIN, {})
    if not data.get(DATA_FRONTEND_URL):
        data[DATA_FRONTEND_URL] = await hass.async_add_executor_job(
            _fingerprinted_url
        )


def frontend_url(hass: HomeAssistant) -> str:
    return hass.data.get(DOMAIN, {}).get(DATA_FRONTEND_URL) or (
        f"{PANEL_MODULE_URL}?v={VERSION}"
    )


def panel_element(hass: HomeAssistant) -> str:
    """Per-build element name (mirrored in the JS): an open tab can't redefine
    an element, so a fixed name would keep showing the old panel."""
    version = frontend_url(hass).rsplit("?v=", 1)[-1]
    return "inkview-panel-" + re.sub(r"[^a-z0-9]", "-", version.lower())


def _registered(hass: HomeAssistant) -> bool:
    return bool(hass.data.get(DOMAIN, {}).get(DATA_PANEL_REGISTERED))


def async_register_panel(hass: HomeAssistant, show_in_sidebar: bool) -> None:
    """Idempotent; re-registers only when the sidebar visibility changes."""
    data = hass.data.setdefault(DOMAIN, {})
    registered = _registered(hass)
    if registered and data.get(DATA_PANEL_IN_SIDEBAR) == show_in_sidebar:
        return
    try:
        # Without a title and icon the frontend keeps the panel out of the sidebar.
        frontend.async_register_built_in_panel(
            hass,
            component_name="custom",
            sidebar_title=PANEL_TITLE if show_in_sidebar else None,
            sidebar_icon=PANEL_ICON if show_in_sidebar else None,
            frontend_url_path=PANEL_URL_PATH,
            require_admin=False,
            config={
                "_panel_custom": {
                    "name": panel_element(hass),
                    "module_url": frontend_url(hass),
                    "embed_iframe": False,
                    "trust_external": False,
                }
            },
            update=registered,
        )
    except ValueError:
        # Raised when the url_path is already taken; treat as registered.
        _LOGGER.debug("InkView panel was already registered; reusing it")
    data[DATA_PANEL_REGISTERED] = True
    data[DATA_PANEL_IN_SIDEBAR] = show_in_sidebar


def async_unregister_panel(hass: HomeAssistant) -> None:
    if not _registered(hass):
        return
    try:
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    except Exception as e:  # noqa: BLE001
        _LOGGER.debug("InkView panel unregister failed (ignored): %s", e)
    data = hass.data.setdefault(DOMAIN, {})
    data[DATA_PANEL_REGISTERED] = False
    data.pop(DATA_PANEL_IN_SIDEBAR, None)

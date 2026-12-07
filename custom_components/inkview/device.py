"""The InkView device every entity hangs off."""
from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo

from .const import DOMAIN, PANEL_URL_PATH, VERSION


def device_info(entry: ConfigEntry) -> DeviceInfo:
    return DeviceInfo(
        identifiers={(DOMAIN, entry.entry_id)},
        name=entry.title or "InkView",
        manufacturer="InkView",
        model="Read-only link",
        sw_version=VERSION,
        entry_type=DeviceEntryType.SERVICE,
        # The device page's "Visit" button: the InkView page, where people
        # find the link details and the energy overview.
        configuration_url=f"homeassistant://{PANEL_URL_PATH}",
    )

"""Config, options and reauth flows. The instance ID and secret are generated
here, never typed in."""
from __future__ import annotations

import secrets
import uuid
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.selector import (
    AreaSelector,
    AreaSelectorConfig,
    EntitySelector,
    EntitySelectorConfig,
)

from .const import (
    CONF_ALL_SENSORS,
    CONF_ALLOWED_AREAS,
    CONF_ALLOWED_ENTITIES,
    CONF_INSTANCE_ID,
    CONF_LINK_EXPIRES_AT,
    CONF_SECRET,
    CONF_SHOW_SIDEBAR_PANEL,
    DOMAIN,
)
from .grant import entry_grant
from .link import async_show_welcome, link_placeholders, new_link_expiry

DEFAULT_TITLE = "InkView"


@callback
def sensors_in_areas(hass: HomeAssistant, area_ids: list[str]) -> list[str]:
    """Enabled sensors in the areas, directly or through their device."""
    if not area_ids:
        return []
    wanted = set(area_ids)
    devices = dr.async_get(hass)
    out: list[str] = []
    for ent in er.async_get(hass).entities.values():
        if ent.domain != "sensor" or ent.disabled_by:
            continue
        area_id = ent.area_id
        if area_id is None and ent.device_id:
            device = devices.async_get(ent.device_id)
            area_id = device.area_id if device else None
        if area_id in wanted:
            out.append(ent.entity_id)
    return out


@callback
def _resolve_allowed(hass: HomeAssistant, user_input: dict[str, Any]) -> list[str]:
    """[] when "all sensors" is on, else the picks plus the picked rooms'
    sensors (expanded now: sensors added to a room later aren't shared)."""
    if user_input.get(CONF_ALL_SENSORS, True):
        return []
    picked = list(user_input.get(CONF_ALLOWED_ENTITIES) or [])
    from_areas = sensors_in_areas(hass, list(user_input.get(CONF_ALLOWED_AREAS) or []))
    return list(dict.fromkeys(picked + from_areas))


def _sensor_fields(all_sensors: bool, entities: list[str]) -> dict:
    return {
        vol.Required(CONF_ALL_SENSORS, default=all_sensors): bool,
        vol.Optional(CONF_ALLOWED_AREAS, default=[]): AreaSelector(
            AreaSelectorConfig(multiple=True)
        ),
        vol.Optional(CONF_ALLOWED_ENTITIES, default=entities): EntitySelector(
            EntitySelectorConfig(domain="sensor", multiple=True)
        ),
    }


class InkViewConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    def __init__(self) -> None:
        self._reauth_entry: ConfigEntry | None = None

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return InkViewOptionsFlow(config_entry)

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}

        if user_input is not None:
            all_sensors = bool(user_input.get(CONF_ALL_SENSORS, True))
            entities = _resolve_allowed(self.hass, user_input)
            if not all_sensors and not entities:
                errors["base"] = "nothing_selected"
            else:
                instance_id = uuid.uuid4().hex
                secret_hex = secrets.token_hex(32)
                await self.async_set_unique_id(instance_id)
                self._abort_if_unique_id_configured()
                async_show_welcome(self.hass, instance_id)
                return self.async_create_entry(
                    title=DEFAULT_TITLE,
                    data={
                        CONF_NAME: DEFAULT_TITLE,
                        CONF_INSTANCE_ID: instance_id,
                        CONF_SECRET: secret_hex,
                        CONF_LINK_EXPIRES_AT: new_link_expiry(),
                        CONF_ALL_SENSORS: all_sensors,
                        CONF_ALLOWED_ENTITIES: entities,
                        CONF_SHOW_SIDEBAR_PANEL: True,
                    },
                    # Rendered in the success dialog: everything the InkView app asks for.
                    description="linked",
                    description_placeholders=link_placeholders(
                        self.hass, instance_id, secret_hex
                    ),
                )

        defaults = user_input or {}
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                _sensor_fields(
                    bool(defaults.get(CONF_ALL_SENSORS, True)),
                    list(defaults.get(CONF_ALLOWED_ENTITIES) or []),
                )
            ),
            errors=errors,
        )

    async def async_step_reauth(
        self, entry_data: dict[str, Any]
    ) -> ConfigFlowResult:
        self._reauth_entry = self.hass.config_entries.async_get_entry(
            self.context["entry_id"]
        )
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        assert self._reauth_entry is not None
        if user_input is None:
            return self.async_show_form(
                step_id="reauth_confirm", data_schema=vol.Schema({})
            )

        secret_hex = secrets.token_hex(32)
        self.hass.config_entries.async_update_entry(
            self._reauth_entry,
            data={
                **self._reauth_entry.data,
                CONF_SECRET: secret_hex,
                CONF_LINK_EXPIRES_AT: new_link_expiry(),
            },
        )
        await self.hass.config_entries.async_reload(self._reauth_entry.entry_id)
        return self.async_abort(
            reason="reauth_successful",
            description_placeholders=link_placeholders(
                self.hass,
                self._reauth_entry.data[CONF_INSTANCE_ID],
                secret_hex,
            ),
        )


class InkViewOptionsFlow(OptionsFlow):
    def __init__(self, config_entry: ConfigEntry) -> None:
        self._entry = config_entry

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(
                title="",
                data={
                    CONF_ALL_SENSORS: bool(
                        user_input.get(CONF_ALL_SENSORS, True)
                    ),
                    CONF_ALLOWED_ENTITIES: _resolve_allowed(self.hass, user_input),
                    CONF_SHOW_SIDEBAR_PANEL: bool(
                        user_input.get(CONF_SHOW_SIDEBAR_PANEL, True)
                    ),
                },
            )

        current_entities = list(
            self._entry.options.get(
                CONF_ALLOWED_ENTITIES,
                self._entry.data.get(CONF_ALLOWED_ENTITIES, []),
            )
        )
        # Default to the grant in force so re-opening options is non-destructive.
        current_all = entry_grant(self._entry) is None
        current_panel = bool(
            self._entry.options.get(
                CONF_SHOW_SIDEBAR_PANEL,
                self._entry.data.get(CONF_SHOW_SIDEBAR_PANEL, True),
            )
        )
        schema = vol.Schema(
            {
                **_sensor_fields(current_all, current_entities),
                vol.Optional(
                    CONF_SHOW_SIDEBAR_PANEL, default=current_panel
                ): bool,
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema)

"""Setup asks only what to share; credentials are generated and shown after."""
import json
import secrets
import time

import pytest
from homeassistant import config_entries
from homeassistant.components.persistent_notification import (
    _async_get_or_create_notifications,
)
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.inkview.auth import bearer
from custom_components.inkview.const import (
    CONF_ALL_SENSORS,
    CONF_ALLOWED_AREAS,
    CONF_ALLOWED_ENTITIES,
    CONF_INSTANCE_ID,
    CONF_SECRET,
    CONF_SHOW_SIDEBAR_PANEL,
    DOMAIN,
)
from custom_components.inkview.http_views.auth import InkViewAuthTokenView


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations):
    # recorder_mock must be requested before hass is created.
    yield


async def _start(hass: HomeAssistant):
    return await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )


async def test_setup_never_asks_for_credentials(hass: HomeAssistant) -> None:
    result = await _start(hass)
    assert result["type"] is FlowResultType.FORM
    fields = {str(k) for k in result["data_schema"].schema}
    assert fields == {CONF_ALL_SENSORS, CONF_ALLOWED_AREAS, CONF_ALLOWED_ENTITIES}


async def test_setup_generates_and_shows_the_link(hass: HomeAssistant) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_ALL_SENSORS: True}
    )
    await hass.async_block_till_done()

    assert result["type"] is FlowResultType.CREATE_ENTRY
    data = result["data"]
    assert len(data[CONF_INSTANCE_ID]) == 32
    assert len(bytes.fromhex(data[CONF_SECRET])) == 32
    assert data[CONF_ALL_SENSORS] is True
    assert data[CONF_ALLOWED_ENTITIES] == []
    assert data[CONF_SHOW_SIDEBAR_PANEL] is True

    assert result["description"] == "linked"
    placeholders = result["description_placeholders"]
    assert placeholders["instance_id"] == data[CONF_INSTANCE_ID]
    assert placeholders["secret"] == data[CONF_SECRET]
    assert "url" not in placeholders


class _Request:
    def __init__(self, hass, body: bytes) -> None:
        self.app = {"hass": hass}
        self.headers = {}
        self.content = self
        self._body = body

    async def read(self, _n: int = -1) -> bytes:
        return self._body


async def test_welcome_notification_until_inkview_connects(
    hass: HomeAssistant,
) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_ALL_SENSORS: True}
    )
    await hass.async_block_till_done()
    instance_id = result["data"][CONF_INSTANCE_ID]
    secret = result["data"][CONF_SECRET]

    notification_id = f"inkview_welcome_{instance_id}"
    notifications = _async_get_or_create_notifications(hass)
    assert notification_id in notifications
    assert secret not in notifications[notification_id]["message"]

    ts, nonce = str(int(time.time())), secrets.token_urlsafe(12)
    sig = bearer.sign_hmac(bytes.fromhex(secret), instance_id.encode(), ts, nonce)
    body = json.dumps(
        {"instance_id": instance_id, "ts": ts, "nonce": nonce, "sig": sig}
    ).encode()
    resp = await InkViewAuthTokenView().post(_Request(hass, body))
    assert resp.status == 200
    assert notification_id not in _async_get_or_create_notifications(hass)


async def test_restricted_setup_needs_a_pick(hass: HomeAssistant) -> None:
    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_ALL_SENSORS: False}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": "nothing_selected"}


async def test_rooms_expand_to_their_sensors(hass: HomeAssistant) -> None:
    kitchen = ar.async_get(hass).async_create("Kitchen")
    ents = er.async_get(hass)
    in_kitchen = ents.async_get_or_create(
        "sensor", "test", "kitchen_power", suggested_object_id="kitchen_power"
    )
    ents.async_update_entity(in_kitchen.entity_id, area_id=kitchen.id)
    ents.async_get_or_create(
        "sensor", "test", "garage_power", suggested_object_id="garage_power"
    )

    result = await _start(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"],
        {
            CONF_ALL_SENSORS: False,
            CONF_ALLOWED_AREAS: [kitchen.id],
            CONF_ALLOWED_ENTITIES: ["sensor.picked"],
        },
    )
    await hass.async_block_till_done()

    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_ALLOWED_ENTITIES] == [
        "sensor.picked",
        "sensor.kitchen_power",
    ]


async def test_reauth_generates_a_new_secret(hass: HomeAssistant) -> None:
    old_secret = secrets.token_hex(32)
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="InkView",
        data={
            CONF_INSTANCE_ID: "inst-reauth",
            CONF_SECRET: old_secret,
            CONF_ALL_SENSORS: True,
            CONF_ALLOWED_ENTITIES: [],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await entry.start_reauth_flow(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reauth_confirm"

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"
    assert entry.data[CONF_SECRET] != old_secret
    assert result["description_placeholders"]["secret"] == entry.data[CONF_SECRET]
    assert result["description_placeholders"]["instance_id"] == "inst-reauth"

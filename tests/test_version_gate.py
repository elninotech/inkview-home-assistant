"""The server's minimum-version header: refuse and raise a Repairs issue when
this integration is too old; ignore it when unauthenticated or malformed."""
import json
import secrets
import time

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.inkview import build_session
from custom_components.inkview.auth import bearer
from custom_components.inkview.const import (
    CONF_ALL_SENSORS,
    CONF_ALLOWED_ENTITIES,
    CONF_INSTANCE_ID,
    CONF_LINK_EXPIRES_AT,
    CONF_SECRET,
    DATA_SESSIONS,
    DOMAIN,
    HEADER_MIN_VERSION,
    ISSUE_UPDATE_REQUIRED,
    VERSION,
)
from custom_components.inkview.http_views.auth import InkViewAuthTokenView
from custom_components.inkview.http_views.states_list import InkViewStatesListView
from custom_components.inkview.version_gate import parse_version

INSTANCE_ID = "inst-min-version"
SECRET = b"\x44" * 32
NEWER = "99.0.0"


class _Body:
    def __init__(self, data: bytes) -> None:
        self._data = data

    async def read(self, _n: int = -1) -> bytes:
        return self._data


class _Request:
    def __init__(self, hass, *, token=None, body=b"", min_version=None) -> None:
        self.app = {"hass": hass}
        self.headers = {}
        if token:
            self.headers["Authorization"] = f"Bearer {token}"
        if min_version is not None:
            self.headers[HEADER_MIN_VERSION] = min_version
        self.content = _Body(body)


def _install_session(hass: HomeAssistant) -> None:
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_INSTANCE_ID: INSTANCE_ID,
            CONF_SECRET: SECRET.hex(),
            CONF_ALL_SENSORS: True,
            CONF_ALLOWED_ENTITIES: [],
            CONF_LINK_EXPIRES_AT: time.time() + 3600,
        },
    )
    hass.data.setdefault(DOMAIN, {}).setdefault(DATA_SESSIONS, {})[
        INSTANCE_ID
    ] = build_session(entry)


async def _mint(hass: HomeAssistant, *, min_version=None, sig=None):
    ts = str(int(time.time()))
    nonce = secrets.token_urlsafe(12)
    sig = sig or bearer.sign_hmac(SECRET, INSTANCE_ID.encode("ascii"), ts, nonce)
    body = json.dumps(
        {"instance_id": INSTANCE_ID, "ts": ts, "nonce": nonce, "sig": sig}
    ).encode()
    return await InkViewAuthTokenView().post(
        _Request(hass, body=body, min_version=min_version)
    )


def _issue(hass: HomeAssistant):
    return ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_UPDATE_REQUIRED)


def test_parse_version():
    assert parse_version("1.2.3") == (1, 2, 3)
    assert parse_version("2") == (2, 0, 0)
    assert parse_version(" 1.10 ") == (1, 10, 0)
    for bad in (None, "", "1.2.3.4", "v1.2", "1.x", "1.2.3-beta", "9" * 7):
        assert parse_version(bad) is None


async def test_supported_version_mints_and_reports_it(hass: HomeAssistant) -> None:
    _install_session(hass)
    resp = await _mint(hass, min_version=VERSION)
    assert resp.status == 200
    assert json.loads(resp.body)["integration_version"] == VERSION
    assert _issue(hass) is None


async def test_too_old_refuses_and_raises_an_issue(hass: HomeAssistant) -> None:
    _install_session(hass)
    resp = await _mint(hass, min_version=NEWER)
    assert resp.status == 426
    assert json.loads(resp.body) == {
        "error": "upgrade_required",
        "version": VERSION,
        "min_version": NEWER,
    }
    issue = _issue(hass)
    assert issue is not None
    assert issue.severity == ir.IssueSeverity.ERROR
    assert issue.translation_placeholders == {
        "version": VERSION,
        "min_version": NEWER,
    }


async def test_bearer_reads_are_gated_too(hass: HomeAssistant) -> None:
    _install_session(hass)
    resp = await _mint(hass)
    token = json.loads(resp.body)["access_token"]

    view = InkViewStatesListView()
    resp = await view.get(_Request(hass, token=token, min_version=NEWER))
    assert resp.status == 426

    # Lowering the minimum clears it.
    resp = await view.get(_Request(hass, token=token, min_version="1.0.0"))
    assert resp.status == 200
    assert _issue(hass) is None


async def test_unauthenticated_header_is_ignored(hass: HomeAssistant) -> None:
    _install_session(hass)
    resp = await _mint(hass, min_version=NEWER, sig="0" * 64)
    assert resp.status == 401
    resp = await InkViewStatesListView().get(
        _Request(hass, token="not-a-token", min_version=NEWER)
    )
    assert resp.status == 401
    assert _issue(hass) is None


async def test_malformed_header_is_ignored(hass: HomeAssistant) -> None:
    _install_session(hass)
    resp = await _mint(hass, min_version="latest")
    assert resp.status == 200
    assert _issue(hass) is None

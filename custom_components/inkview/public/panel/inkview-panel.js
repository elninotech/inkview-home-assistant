// InkView sidebar panel: vanilla custom element, no build step.
// The total comes from `sensor.inkview_total_energy` (sensor.py); its
// `contributing_sensors` attribute carries the per-sensor breakdown.

const TOTAL_ENTITY = "sensor.inkview_total_energy";

const REFRESH_MS = 5 * 60 * 1000;
const DAY = 86400;
const WARN_SECONDS = 14 * DAY;
const SECRET_MASK = "•".repeat(24);

// Escape anything from outside this file (names, ids, errors) before it goes into innerHTML.
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const storage = {
  get(area, key) {
    try { return window[area].getItem(key); } catch (_e) { return null; }
  },
  set(area, key, value) {
    try { window[area].setItem(key, value); } catch (_e) { /* private mode */ }
  },
};

function remainingLabel(seconds) {
  if (seconds <= 0) return "expired";
  const days = Math.floor(seconds / DAY);
  if (days >= 335) return "1 year";
  if (days >= 60) return `${Math.round(days / 30.4)} months`;
  if (days >= 14) return `${Math.floor(days / 7)} weeks`;
  if (days >= 2) return `${days} days`;
  if (days === 1) return "1 day";
  const hours = Math.floor(seconds / 3600);
  return hours >= 1 ? `${hours} hour${hours === 1 ? "" : "s"}` : "less than an hour";
}

function fmtKwh(v, lang) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return v.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

class InkViewPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._rendered = false;
    this._creds = null;
    this._credsError = null;
    this._dialogOpener = null;
  }

  set hass(hass) {
    const first = this._hass === null;
    this._hass = hass;
    if (first) {
      this._renderShell();
      this._startTimer();
    }
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) menu.hass = hass;
    this._fetchCredentials();
    this._renderEnergy();
    this._renderStatus();
  }
  get hass() { return this._hass; }

  set narrow(v) {
    this._narrow = !!v;
    this.classList.toggle("narrow", this._narrow);
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) menu.narrow = this._narrow;
  }
  set panel(v) { this._panel = v; }
  set route(v) { this._route = v; }

  connectedCallback() {
    if (this._hass) this._startTimer();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
  }

  _startTimer() {
    if (this._timer) return;
    // Keeps the link-expiry pill current; the energy total arrives with `hass`.
    this._timer = setInterval(() => this._fetchCredentials(true), REFRESH_MS);
  }

  _lang() {
    return this._hass?.locale?.language || this._hass?.language || undefined;
  }

  _kwh(v) {
    return fmtKwh(v, this._lang());
  }

  _fetchCredentials(force = false) {
    // Backend is require_admin; skip for non-admins so the connect section stays hidden instead of erroring.
    if (!this._hass?.user?.is_admin || !this._hass?.connection) return;
    if (this._credsFetched && !force) return;
    this._credsFetched = true; // failures retry on the refresh timer
    return this._hass.connection
      .sendMessagePromise({ type: "inkview/credentials" })
      .then((res) => {
        this._creds = Array.isArray(res?.sessions) ? res.sessions : [];
        this._haUrl = typeof res?.ha_url === "string" ? res.ha_url : null;
        this._update = res?.update_required || null;
        this._credsError = null;
        this._renderCredentials();
        this._renderStatus();
        this._maybeWarnAboutLink();
        return this._creds;
      })
      .catch((err) => {
        this._credsError = err?.message || err?.code || "unavailable";
        this._renderCredentials();
        return null;
      });
  }

  _renderShell() {
    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="page">
        <header class="top">
          <ha-menu-button class="menu"></ha-menu-button>
          <svg class="brand" viewBox="0 0 240 64" role="img" aria-label="InkView">
            <rect width="64" height="64" rx="14" fill="currentColor"/>
            <rect x="16" y="14" width="32" height="36" rx="4" style="fill: var(--iv-bg)"/>
            <rect x="22" y="22" width="20" height="3" rx="1.5" fill="currentColor"/>
            <rect x="22" y="30" width="14" height="3" rx="1.5" fill="currentColor" fill-opacity="0.6"/>
            <rect x="22" y="38" width="17" height="3" rx="1.5" fill="currentColor" fill-opacity="0.4"/>
            <text x="80" y="44" font-family="inherit" font-size="34" font-weight="650" letter-spacing="-0.5" fill="currentColor">InkView</text>
          </svg>
          <div class="top-actions">
            <button class="icon-btn" id="refresh" title="Refresh now" aria-label="Refresh now">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z"/></svg>
            </button>
          </div>
        </header>

        <div class="update-banner" id="update-banner" role="alert" hidden></div>

        <div class="banner" id="banner" hidden></div>

        <section class="total" id="total" aria-live="polite">
          <div class="total-label">Total energy</div>
          <div class="total-value">
            <span class="total-number" id="total-number">—</span>
            <span class="total-unit">kWh</span>
          </div>
          <div class="total-foot" id="total-foot">No data yet</div>
        </section>

        <section class="section" id="breakdown">
          <h2>Contributing sensors <span class="count" id="contrib-count"></span></h2>
          <ul class="sources" id="sources"></ul>
        </section>

        <section class="section" id="connect" hidden>
          <h2 id="connect-title">Connect InkView</h2>
          <div id="connect-intro"></div>
          <div id="creds"></div>
        </section>

        <footer class="status">
          <span class="conn"><span id="conn-dot" class="dot"></span><span id="conn-label">InkView</span></span>
          <button class="pill" id="link-pill" hidden></button>
          <span class="readonly">Read-only access</span>
          <a href="/config/integrations/integration/inkview">Integration settings</a>
        </footer>
      </div>
      <div class="scrim" id="scrim" hidden>
        <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" id="dialog"></div>
      </div>
    `;
    this._rendered = true;
    const $ = (id) => this.shadowRoot.getElementById(id);
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) { menu.hass = this._hass; menu.narrow = this._narrow; }

    $("refresh").addEventListener("click", () => {
      this._hass?.callService("inkview", "refresh", {}).catch(() => {});
    });
    $("link-pill").addEventListener("click", (e) => this._openLinkDialog(false, e.currentTarget));
    $("scrim").addEventListener("click", (e) => { if (e.target.id === "scrim") this._closeDialog(); });
    this.shadowRoot.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("scrim").hidden) this._closeDialog();
    });
    this._renderEnergy();
  }

  _renderEnergy() {
    if (!this._rendered) return;
    const $ = (id) => this.shadowRoot.getElementById(id);
    const st = this._hass?.states[TOTAL_ENTITY] || null;
    const value = st ? Number.parseFloat(st.state) : NaN;
    const count = Number(st?.attributes?.sensor_count ?? 0);
    const computedAt = Date.parse(st?.attributes?.computed_at ?? "");
    const optionsLink = `<a href="/config/integrations/integration/inkview">InkView options</a>`;

    $("total-number").textContent = Number.isFinite(value) ? this._kwh(value) : "—";

    const banner = $("banner");
    banner.hidden = !!st && count > 0;
    if (!st) {
      banner.className = "banner notice";
      banner.textContent = "Waiting for the first reading. The total appears a few seconds after setup.";
    } else if (count === 0) {
      banner.className = "banner notice";
      banner.innerHTML = `<strong>No energy sensors selected.</strong> Pick at least one Wh or kWh sensor in ${optionsLink} to fill in the total.`;
    }

    const sensors = `${count} sensor${count === 1 ? "" : "s"}`;
    $("total-foot").textContent = Number.isFinite(computedAt)
      ? `Updated ${this._ago(computedAt)} · ${sensors}`
      : count ? sensors : "No data yet";

    const rows = Array.isArray(st?.attributes?.contributing_sensors) ? st.attributes.contributing_sensors : [];
    $("contrib-count").textContent = rows.length ? String(rows.length) : "";
    if (!rows.length) {
      $("sources").innerHTML = `<li class="empty">Nothing added up yet.</li>`;
      return;
    }
    const max = Math.max(0.0001, ...rows.map((r) => Math.abs(Number(r.kwh) || 0)));
    $("sources").innerHTML = rows.map((r) => {
      const kwh = Number(r.kwh) || 0;
      return `
        <li>
          <span class="row-name" title="${esc(r.entity_id)}">${esc(r.name || r.entity_id)}</span>
          <span class="row-val">${this._kwh(kwh)} kWh</span>
          <span class="bar"><span style="width:${(Math.abs(kwh) / max) * 100}%"></span></span>
        </li>`;
    }).join("");
  }

  _linkInfo() {
    const withExpiry = (this._creds || []).filter((s) => typeof s.link_expires_at === "number");
    if (!withExpiry.length) return null;
    const soonest = withExpiry.reduce((a, b) => (a.link_expires_at <= b.link_expires_at ? a : b));
    return { ...soonest, remaining: soonest.link_expires_at - Date.now() / 1000 };
  }

  _renderStatus() {
    if (!this._rendered) return;
    const $ = (id) => this.shadowRoot.getElementById(id);

    const conn = this._hass?.states["binary_sensor.inkview_connected"];
    $("conn-dot").className = "dot " + (!conn ? "" : conn.state === "on" ? "on" : "off");
    $("conn-label").textContent = !conn ? "InkView" : conn.state === "on" ? "InkView connected" : "InkView not connected";

    const onboarding = conn?.state !== "on";
    if (onboarding !== this._onboarding) {
      this._onboarding = onboarding;
      this._renderCredentials();
    }

    const update = this._update;
    $("update-banner").hidden = !update;
    if (update) {
      $("update-banner").innerHTML = `<strong>Update the InkView integration.</strong> InkView needs version ${esc(update.min_version)} or newer (you have ${esc(update.version)}), so your screen has stopped updating. Update it in HACS, then restart Home Assistant.`;
    }

    const link = this._linkInfo();
    const pill = $("link-pill");
    pill.hidden = !link;
    if (link) {
      const left = remainingLabel(link.remaining);
      pill.textContent = link.remaining <= 0 ? "Link expired" : `Link valid for ${left}`;
      pill.className = "pill" + (link.remaining <= 0 ? " bad" : link.remaining <= WARN_SECONDS ? " warn" : "");
      pill.title = `Expires ${new Date(link.link_expires_at * 1000).toLocaleString(this._lang())}. Click to manage.`;
    }
  }

  _ago(ms) {
    const secs = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (secs < 60) return "just now";
    const mins = Math.round(secs / 60);
    return mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  }

  _renderCredentials() {
    const card = this.shadowRoot.getElementById("connect");
    const host = this.shadowRoot.getElementById("creds");
    if (!card || !host) return;
    if (this._credsError) {
      card.hidden = false;
      host.innerHTML = `<p class="notice">Couldn't load the link details (${esc(this._credsError)}).</p>`;
      return;
    }
    const sessions = this._creds || [];
    card.hidden = !sessions.length;

    // Until InkView checks in, the next step goes first; afterwards it moves below the energy figures.
    const onboarding = !!this._onboarding;
    const page = this.shadowRoot.querySelector(".page");
    const anchor = this.shadowRoot.getElementById(onboarding ? "total" : "breakdown");
    page.insertBefore(card, onboarding ? anchor : anchor.nextSibling);
    card.classList.toggle("onboarding", onboarding);
    this.shadowRoot.getElementById("connect-title").textContent = onboarding ? "Connect your InkView" : "Connect InkView";
    this.shadowRoot.getElementById("connect-intro").innerHTML = onboarding
      ? `<ol class="steps">
          <li>Open the InkView app and add <strong>Home Assistant</strong>.</li>
          <li>Copy the three values below into it.</li>
          <li>That's it. This page shows <strong>InkView connected</strong> at the bottom once InkView checks in, within a few minutes.</li>
        </ol>`
      : `<p class="lede">In the InkView app, choose Home Assistant and paste these in. You can come back here any time.</p>`;

    host.innerHTML = sessions.map((s, i) => `
      <div class="cred-block">
        ${sessions.length > 1 ? `<h3>${esc(s.title || "InkView")}</h3>` : ""}
        ${this._credFieldsHtml(s, `s${i}`)}
      </div>`).join("");
    this._wireCredButtons(host);
  }

  _credFieldsHtml(s, idPrefix) {
    const instance = esc(s.instance_id || "");
    const secret = esc(s.secret || "");
    const url = esc(this._haUrl || "");
    return `
      ${url ? `
      <div class="field">
        <label for="${idPrefix}-url">Home Assistant URL</label>
        <div class="field-row">
          <code class="value" id="${idPrefix}-url">${url}</code>
          <button class="btn" data-copy="${url}">Copy</button>
        </div>
      </div>` : ""}
      <div class="field">
        <label for="${idPrefix}-id">Instance ID</label>
        <div class="field-row">
          <code class="value" id="${idPrefix}-id">${instance}</code>
          <button class="btn" data-copy="${instance}">Copy</button>
        </div>
      </div>
      <div class="field">
        <label for="${idPrefix}-secret">Shared secret</label>
        <div class="field-row">
          <code class="value" id="${idPrefix}-secret" data-full="${secret}" data-masked="1">${SECRET_MASK}</code>
          <button class="btn reveal" data-target="${idPrefix}-secret" aria-controls="${idPrefix}-secret">Show</button>
          <button class="btn" data-copy="${secret}">Copy</button>
        </div>
      </div>`;
  }

  _wireCredButtons(host) {
    host.querySelectorAll(".reveal").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = this.shadowRoot.getElementById(btn.dataset.target);
        if (!code) return;
        const masked = code.dataset.masked === "1";
        code.textContent = masked ? code.dataset.full : SECRET_MASK;
        code.dataset.masked = masked ? "0" : "1";
        btn.textContent = masked ? "Hide" : "Show";
      });
    });
    host.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ok = await this._copyText(btn.dataset.copy);
        btn.textContent = ok ? "Copied" : "Copy failed";
        btn.classList.toggle("done", ok);
        setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("done"); }, 1400);
      });
    });
  }

  async _copyText(text) {
    // navigator.clipboard needs a secure context (HTTPS / localhost).
    if (window.isSecureContext && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_e) {
        // fall through to the legacy path
      }
    }
    // Plain-http LAN access: execCommand still works there.
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (_e) {
      return false;
    }
  }

  // `run` may be async; the dialog closes when it settles unless it resolves to false.
  _openDialog({ title, body, actions }, opener) {
    const scrim = this.shadowRoot.getElementById("scrim");
    const dlg = this.shadowRoot.getElementById("dialog");
    if (opener) this._dialogOpener = opener;
    dlg.innerHTML = `
      <h2 id="dlg-title">${title}</h2>
      <div class="dlg-body">${body}</div>
      <p class="dlg-error" id="dlg-error" hidden></p>
      <div class="dlg-actions">
        ${actions.map((a, i) => `<button class="btn ${a.kind || "quiet"}" data-i="${i}">${a.label}</button>`).join("")}
      </div>`;
    scrim.hidden = false;
    this._wireCredButtons(dlg);
    const buttons = [...dlg.querySelectorAll(".dlg-actions button")];
    buttons.forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = actions[Number(btn.dataset.i)];
        if (!action.run) { this._closeDialog(); return; }
        buttons.forEach((b) => (b.disabled = true));
        try {
          const keepOpen = (await action.run()) === false;
          if (!keepOpen) this._closeDialog();
        } catch (err) {
          const e = this.shadowRoot.getElementById("dlg-error");
          if (e) {
            e.hidden = false;
            e.textContent = `That didn't work: ${err?.message || err?.code || "unknown error"}. Nothing was changed.`;
          }
        } finally {
          buttons.forEach((b) => (b.disabled = false));
        }
      });
    });
    (dlg.querySelector(".btn.primary") || buttons[0])?.focus();
  }

  _closeDialog() {
    const scrim = this.shadowRoot.getElementById("scrim");
    if (scrim.hidden) return;
    scrim.hidden = true;
    this.shadowRoot.getElementById("dialog").innerHTML = "";
    this._dialogOpener?.focus?.();
    this._dialogOpener = null;
  }

  _maybeWarnAboutLink() {
    const link = this._linkInfo();
    if (!link || link.remaining > WARN_SECONDS) return;
    // Once per browser session per link, so it doesn't nag on every visit.
    const key = `inkview.linkWarned.${link.entry_id}.${link.link_expires_at}`;
    if (storage.get("sessionStorage", key)) return;
    storage.set("sessionStorage", key, "1");
    if (this.shadowRoot.getElementById("scrim").hidden) this._openLinkDialog(true);
  }

  _openLinkDialog(urgent, opener) {
    const link = this._linkInfo();
    if (!link) return;
    const expired = link.remaining <= 0;
    const until = new Date(link.link_expires_at * 1000).toLocaleDateString(this._lang(), { day: "numeric", month: "long", year: "numeric" });
    const title = expired
      ? "Your InkView link has expired"
      : urgent
        ? `Your InkView link expires in ${remainingLabel(link.remaining)}`
        : "InkView link";
    const status = expired
      ? "InkView can't read your sensors any more, so its screen has stopped updating."
      : `The link works until ${esc(until)}. After that InkView can't read your sensors and its screen stops updating.`;

    this._openDialog(
      {
        title,
        body: `
          <p>${status}</p>
          <p><strong>Create a new link</strong> (recommended): a fresh secret, valid for a year. InkView stops updating until you paste it into the InkView app.</p>
          <p><strong>Extend the current link</strong>: the same secret keeps working for another year. Nothing changes on the InkView side.</p>`,
        actions: [
          { label: "Create new link", kind: "primary", run: () => this._rotateLink() },
          { label: "Extend by 1 year", kind: "quiet", run: () => this._extendLink() },
          { label: urgent ? "Not now" : "Close", kind: "text" },
        ],
      },
      opener,
    );
  }

  async _extendLink() {
    await this._hass.callService("inkview", "extend_link", {});
    await this._reloadCredentials();
  }

  async _rotateLink() {
    await this._hass.callService("inkview", "rotate_secret", {});
    const sessions = await this._reloadCredentials();
    if (!sessions) {
      this._openDialog({
        title: "New link created",
        body: `<p>The old secret no longer works, but the new one couldn't be loaded yet. Reopen the InkView panel to copy it.</p>`,
        actions: [{ label: "Close", kind: "primary" }],
      });
      return false;
    }
    this._openDialog({
      title: "New link created",
      body: `
        <p>Paste these into the InkView app to re-link it. The old secret no longer works.</p>
        ${sessions.map((s, i) => `
          ${sessions.length > 1 ? `<h3>${esc(s.title || "InkView")}</h3>` : ""}
          ${this._credFieldsHtml(s, `new${i}`)}`).join("")}`,
      actions: [{ label: "Done", kind: "primary" }],
    });
    return false; // keep open: it now shows the new credentials
  }

  // The service reloads the config entry, so poll until every session shows the
  // new secret or expiry. Resolves to the sessions, or null if that never happens.
  async _reloadCredentials() {
    const before = new Map((this._creds || []).map((s) => [s.entry_id, s]));
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const sessions = await this._fetchCredentials(true);
      const updated = sessions?.length && sessions.every((s) => {
        const old = before.get(s.entry_id);
        return !old || old.secret !== s.secret || old.link_expires_at !== s.link_expires_at;
      });
      if (updated) return sessions;
    }
    return null;
  }
}

const STYLES = `
  :host {
    --iv-bg: var(--primary-background-color, #f4f5f6);
    --iv-surface: var(--card-background-color, #ffffff);
    --iv-text: var(--primary-text-color, #1d2125);
    --iv-muted: var(--secondary-text-color, #5d646c);
    --iv-line: var(--divider-color, rgba(0, 0, 0, 0.12));
    --iv-accent: var(--primary-color, #03a9f4);
    --iv-warn: var(--warning-color, #f0a020);
    --iv-bad: var(--error-color, #db4437);
    --iv-good: var(--success-color, #43a047);

    display: block;
    min-height: 100%;
    background: var(--iv-bg);
    color: var(--iv-text);
    font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif));
    -webkit-font-smoothing: antialiased;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  a { color: var(--iv-accent); }
  button { font: inherit; color: inherit; }
  button:focus-visible, a:focus-visible { outline: 2px solid var(--iv-accent); outline-offset: 2px; }

  .page { max-width: 880px; margin: 0 auto; padding: 20px 32px 40px; }
  :host(.narrow) .page { padding: 8px 16px 32px; }

  .top { display: flex; align-items: center; gap: 12px; min-height: 56px; }
  .menu { display: none; margin-left: -8px; }
  :host(.narrow) .menu { display: block; }
  .brand { height: 26px; width: auto; color: var(--iv-text); }
  .top-actions { margin-left: auto; display: flex; align-items: center; gap: 6px; }

  .icon-btn {
    display: inline-grid; place-items: center; width: 40px; height: 40px;
    border-radius: 50%; border: 0; background: none; cursor: pointer; color: var(--iv-muted);
  }
  .icon-btn:hover { background: color-mix(in srgb, var(--iv-text) 6%, transparent); color: var(--iv-text); }

  .update-banner {
    margin: 8px 0 4px; padding: 10px 14px; border-radius: 10px; font-size: 14px; line-height: 1.45;
    background: color-mix(in srgb, var(--iv-bad) 12%, var(--iv-surface));
    border: 1px solid color-mix(in srgb, var(--iv-bad) 45%, transparent);
  }
  .total {
    margin: 16px 0 32px; padding: 22px 24px; border-radius: 16px;
    background: var(--iv-surface); border: 1px solid var(--iv-line);
  }
  .total-label { font-size: 14px; color: var(--iv-muted); margin-bottom: 6px; }
  .total-value { display: flex; align-items: baseline; gap: 8px; }
  .total-number { font-size: 48px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .total-unit { font-size: 18px; color: var(--iv-muted); }
  .total-foot { margin-top: 8px; font-size: 13px; color: var(--iv-muted); }
  :host(.narrow) .total-number { font-size: 38px; }

  .section { margin-bottom: 32px; }
  .section h2, .dialog h2 { margin: 0 0 12px; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
  .lede { margin: -6px 0 14px; color: var(--iv-muted); font-size: 14px; }
  .notice {
    margin: 0 0 14px; padding: 10px 14px; border-radius: 10px; font-size: 14px; line-height: 1.5;
    background: color-mix(in srgb, var(--iv-accent) 9%, var(--iv-surface));
  }
  .banner.notice { margin: 8px 0 0; }
  .count { margin-left: 6px; font-size: 14px; font-weight: 400; color: var(--iv-muted); }
  .sources { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
  .sources li { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; font-size: 14px; }
  .sources .empty { display: block; color: var(--iv-muted); }
  .row-name { color: var(--iv-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-val { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bar { grid-column: 1 / -1; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--iv-text) 7%, transparent); overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: 2px; background: var(--iv-accent); transition: width 0.4s ease; }

  #connect.onboarding {
    padding: 20px 22px 22px; border-radius: 16px;
    background: var(--iv-surface); border: 1px solid color-mix(in srgb, var(--iv-accent) 45%, var(--iv-line));
  }
  .steps { margin: 0 0 18px; padding-left: 22px; display: grid; gap: 6px; font-size: 14.5px; line-height: 1.5; }
  .cred-block { display: grid; gap: 14px; }
  .cred-block + .cred-block { margin-top: 20px; }
  .cred-block h3, .dlg-body h3 { margin: 0; font-size: 15px; font-weight: 600; }
  .field { display: grid; gap: 6px; }
  .field label { font-size: 13px; color: var(--iv-muted); }
  .field-row { display: flex; gap: 8px; align-items: center; }
  .value {
    flex: 1; min-width: 0; padding: 9px 12px; border-radius: 8px;
    background: var(--iv-surface); border: 1px solid var(--iv-line);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .btn {
    flex: 0 0 auto; padding: 8px 14px; border-radius: 8px; cursor: pointer; font-size: 14px;
    border: 1px solid var(--iv-line); background: var(--iv-surface); color: var(--iv-text);
  }
  .btn:hover { background: color-mix(in srgb, var(--iv-text) 5%, var(--iv-surface)); }
  .btn:disabled { opacity: 0.6; cursor: progress; }
  .btn.done { border-color: var(--iv-good); color: var(--iv-good); }
  .btn.primary { background: var(--iv-accent); border-color: var(--iv-accent); color: var(--text-primary-color, #fff); font-weight: 600; }
  .btn.primary:hover { background: color-mix(in srgb, var(--iv-accent) 88%, #000); }
  .btn.text { border-color: transparent; background: none; color: var(--iv-muted); }

  .status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; padding-top: 16px; border-top: 1px solid var(--iv-line); font-size: 13px; color: var(--iv-muted); }
  .status a { color: inherit; }
  .conn { display: inline-flex; align-items: center; gap: 8px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--iv-muted); }
  .dot.on { background: var(--iv-good); }
  .dot.off { background: var(--iv-bad); }
  .pill {
    border: 1px solid var(--iv-line); background: var(--iv-surface); cursor: pointer;
    padding: 5px 12px; border-radius: 999px; font-size: 13px; color: var(--iv-text);
  }
  .pill.warn { border-color: var(--iv-warn); background: color-mix(in srgb, var(--iv-warn) 14%, var(--iv-surface)); }
  .pill.bad { border-color: var(--iv-bad); color: var(--iv-bad); }

  .scrim {
    position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 16px;
    background: rgba(0, 0, 0, 0.45);
  }
  .scrim[hidden] { display: none; }
  .dialog {
    width: min(480px, 100%); max-height: calc(100vh - 32px); overflow: auto;
    padding: 24px; border-radius: 16px;
    background: var(--iv-surface); color: var(--iv-text);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
    animation: rise 0.16s ease-out;
  }
  .dlg-body { display: grid; gap: 12px; font-size: 14.5px; line-height: 1.55; }
  .dlg-body p { margin: 0; }
  .dlg-error { margin: 14px 0 0; color: var(--iv-bad); font-size: 14px; }
  .dlg-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 22px; }
  @keyframes rise { from { opacity: 0; transform: translateY(6px); } }

  @media (prefers-reduced-motion: reduce) {
    .dialog { animation: none; }
    .bar span { transition: none; }
  }
  @media (max-width: 520px) {
    .top { flex-wrap: wrap; }
    .dlg-actions { flex-direction: column-reverse; align-items: stretch; }
  }
`;

// Element named per build (mirrors panel.py), so an open tab picks up a new version.
const BUILD = (new URL(import.meta.url).searchParams.get("v") || "dev").toLowerCase().replace(/[^a-z0-9]/g, "-");
const PANEL_ELEMENT = `inkview-panel-${BUILD}`;
if (!customElements.get(PANEL_ELEMENT)) {
  customElements.define(PANEL_ELEMENT, InkViewPanel);
}

<p align="center">
  <img src="custom_components/inkview/brand/logo@2x.png" alt="InkView" width="256">
</p>

# InkView for Home Assistant

Connects Home Assistant to your [InkView](https://inkview.io) e-ink display
over a secure, **read-only** API. You don't need a long-lived access token,
and InkView can never control or change anything in your home.

## Features

- **Read-only access you control.** You pick which sensors InkView can see
  (all of them, or a short list), and you can change the list at any time.
- **Energy total.** `sensor.inkview_total_energy` adds up the energy meters
  InkView can read, in kWh. The InkView page shows the total and each meter
  that goes into it.
- **Connection status.** `binary_sensor.inkview_connected` shows whether
  InkView has been in touch recently.
- **A link that expires.** The link between Home Assistant and InkView lasts
  a year. Two weeks before it runs out, the panel and Settings → Repairs
  remind you to create a new link or extend the current one.
- **Update reminders.** If InkView needs a newer version of this
  integration, Settings → Repairs and the InkView page tell you, and InkView
  stops reading your sensors until you update. Nothing is ever updated or
  installed for you.
- **Security controls.** Services to rotate the shared secret
  (`inkview.rotate_secret`), revoke every issued token
  (`inkview.revoke_all_tokens`), or extend the link by a year
  (`inkview.extend_link`).

## Installation

### HACS (recommended)

1. In HACS, search for **InkView** and click **Download**.
2. **Restart Home Assistant.**

### Manual

Copy `custom_components/inkview/` into your `config/custom_components/`
folder, then restart Home Assistant.

## Setup

1. Go to **Settings → Devices & services → Add integration → InkView**.
2. Choose what InkView can see: every sensor, the sensors in some rooms, or
   sensors you pick one by one.
3. Home Assistant shows the **Home Assistant URL**, **Instance ID** and
   **Secret**. In the InkView app, choose Home Assistant and paste them in.

You can find these details again on the InkView page (in the sidebar, or at
`/inkview`). To change what InkView can see, open the integration and click
**Configure**.

The InkView page works even if you hide it from the sidebar in the
integration's options.

## Requirements

- Home Assistant 2024.6 or newer. You need 2026.3 or newer to see the
  integration's icon and logo.
- HACS shows a placeholder icon for InkView for now: its store doesn't read
  icons that integrations ship themselves yet
  ([hacs/integration#5171](https://github.com/hacs/integration/issues/5171)).
  Home Assistant itself shows the real icon.

## Support

Report bugs and request features on the
[issue tracker](https://github.com/elninotech/inkview-home-assistant/issues).

## License

See [LICENSE](LICENSE).

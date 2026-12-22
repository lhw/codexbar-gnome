# CodexBar for GNOME

A GNOME Shell 50 and 51 panel extension for AI provider usage limits, balances, and
costs, powered by a [`codexbar serve`](https://github.com/steipete/CodexBar)
server on this computer or another one.
Uses your GNOME theme. An optional browser-session helper adds usage history.

## Screenshots

<table>
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/popup.png" width="300" alt="Popup with OpenCode Go selected: provider tabs with load underlines, three usage bars with pace ticks, and the footer actions"><br>
      <sub><b>OpenCode Go</b><br>Usage windows</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/balance.png" width="300" alt="DeepSeek tab showing a balance value rather than a usage bar"><br>
      <sub><b>DeepSeek</b><br>Balance</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/codex.png" width="300" alt="Codex tab with the account redacted"><br>
      <sub><b>Codex</b><br>Weekly usage</sub>
    </td>
  </tr>
</table>

### With the optional browser-session daemon

These charts **require the browser-session daemon and a signed-in browser
session**. They are off by default; see [setup and security](#browser-session-helper).

<table>
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/browser-codex.png" width="300" alt="Codex tab with browser-enriched token totals and an expanded 30-day token activity chart"><br>
      <sub><b>Codex</b><br>30-day web token activity</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/browser-opencodego.png" width="300" alt="OpenCode Go tab with 24-hour organization-wide Console usage and an expanded model-cost chart"><br>
      <sub><b>OpenCode Go</b><br>Console usage and model costs</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/screenshots/browser-deepseek.png" width="300" alt="DeepSeek tab with browser usage totals and expanded daily spend and token charts"><br>
      <sub><b>DeepSeek</b><br>Daily spend and token history</sub>
    </td>
  </tr>
</table>

## Install

Download `codexbar-gnome@lhw.shell-extension.zip` from the
[latest release](https://github.com/lhw/codexbar-gnome/releases/latest), then install it:

```sh
gnome-extensions install --force ~/Downloads/codexbar-gnome@lhw.shell-extension.zip
```

On Wayland, log out and back in after installing so the shell
picks up the new extension, then enable **CodexBar** in the Extensions app.

## Connect

The extension reads everything from `codexbar serve`, the same server
[codexbar-firefox](https://github.com/lhw/codexbar-firefox) uses. CodexBar only
has to be installed where the server runs.

**On this computer**, run `codexbar serve`. The default address,
`http://127.0.0.1:8080`, needs no token.

**On another computer**, start it with a token and a network address:

```sh
export CODEXBAR_DASHBOARD_TOKEN="$(openssl rand -hex 32)"
codexbar serve --host 192.168.1.10 --allow-plain-http
```

Then enter the **Server URL** and **Dashboard token** under **Settings →
CodexBar server** and press the apply button in each row. **Connection** shows
whether it worked.

Plain HTTP sends the token and your usage unencrypted, so use it only on a
network you trust, or put the server behind an HTTPS reverse proxy. The token is
stored unencrypted in your GNOME settings, is sent only to the configured
address, and is cleared when you change to a different server.

## Usage and settings

Enable providers in CodexBar on the server and their tabs appear automatically. The popup
shows usage windows, per-model limits, reset times, balances, spend, and daily
cost history, with
links to the selected provider's dashboard and status page.

In **Settings**, choose the refresh interval, toggle pace indicators, and pick
the **primary provider** tracked by the panel bar. The bar changes from blue to
amber to red as usage approaches its limit.

## Browser-session helper

Experimental and off by default. It only fetches what the server cannot provide:
Codex token activity, OpenCode Console usage, and Codex credit or DeepSeek
history when the server does not report them. OpenCode costs cover the whole
organization, not just Go, and are not out-of-pocket billing.

Supports Firefox/Waterfox for all three providers; Chrome/Chromium currently
supports DeepSeek only. Data from the server remains available if the helper fails.

### Setup and start

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and sign in
to your providers in the browser. Under **Settings → Optional browser helper**:

1. Click **Find profiles** and confirm the local session scan.
2. Select your browser profile.
3. Enable **Allow browser-session access and show usage**.
4. Click **Set up & start** and confirm downloads and the login service.

Setup downloads an isolated Python environment and dependencies, then starts a
systemd user service at login. Use **Stop** to stop it and disable automatic
startup. Switching browser access off pauses new requests; in-flight requests
may finish. Installing the extension or opening Settings does not start it.

### Security

- The separate daemon reads provider-specific browser credentials and contacts
  unofficial endpoints, which may change. The Shell extension only reads
  sanitized usage caches; credentials and raw responses are not stored in those
  caches or logs.
- Browser databases are read without modifying the originals. Temporary
  snapshots can include other sites' cookies or local storage and may remain
  after a crash.
- The optional **Codex FlareSolverr URL** sends ChatGPT session cookies to that
  server when Cloudflare blocks access. Use only a trusted server, with HTTPS
  unless it is local. Leave it blank to disable this fallback.

### Troubleshooting

Session errors appear in the popup and Settings. If a session expires, sign in
again in the selected browser profile; the helper retries automatically. For
service problems, check:

```sh
journalctl --user -u codexbar-browser-session.service -n 30
```

## Development

`./install.sh` is for development only: it builds, tests, and installs a local
checkout. See [AGENTS.md](AGENTS.md) for build and test instructions.

## Credits

Fork of [InledGroup/codexbar-gnome](https://github.com/InledGroup/codexbar-gnome).
Provider logos from [CodexBar](https://github.com/steipete/CodexBar/tree/main/docs/logos).
MIT licensed; see [LICENSE.md](LICENSE.md).

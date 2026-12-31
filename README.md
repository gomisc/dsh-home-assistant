# @sh4de/dsh-home-assistant

`@sh4de/dsh-home-assistant` is a [DeepSeek Harness](https://github.com/deepseek-ai/dsh) (DSH)
0.3.0-rc.2 Cordis plugin: it registers the **Home Assistant** MCP server
(Streamable HTTP, `http://<ha>:8123/api/mcp`), ships Home Assistant agent skills and a native
DSH Go panel for URL, SSH tunnel and long-lived token setup. MIT licensed.

## Features

- **Home Assistant MCP server** (Streamable HTTP, `http://<ha>:8123/api/mcp`).
  - **URL mode (direct)**: the plugin creates the profile row `mcp-server-home-assistant`
    (plugin `@deepseek-ai/dsh-mcp-manager/server`) through the `configEditor` service — the
    server is visible in the DSH Go **Connectors** tab and in `mcpManager.list()`.
  - **SSH mode** (ssh.enabled + host + remoteHost): only [`@sh4de/dsh-mcp-hub`](https://www.npmjs.com/package/@sh4de/dsh-mcp-hub)
    can build SSH tunnels — the plugin writes a `servers.home-assistant` entry into the hub
    settings (`settings.mutate('mcp-hub', …)`) with `direct` and/or `via-ssh` upstreams
    (path `/api/mcp`) and removes its own profile row. The SSH connector is visible in the
    MCP hub panel.
  - **Without `configEditor`**: fallback — direct registration in `ctx.mcpManager` (the panel
    warns that the Connectors tab will not show the server).
  - **Disable/remove**: **Disconnect** / **Remove connector** remove the profile row and the
    plugin's own hub entry (other entries are never touched).
- **The token lives in credentials** (`HA_MCP_TOKEN`) and never reaches the config, the hub
  settings or the logs. Headers carry the credential template
  `Bearer ${credential:HA_MCP_TOKEN}`, which `dsh-mcp-client` resolves.
- **DSH Go panel** (`home-assistant`): status, mode, URL and SSH parameters without secrets,
  prompt forms for URL/SSH/token setup, actions **Connect**, **Disconnect**, **Remove
  connector**, **Recheck**.
- **Skills** (`skills/<name>/SKILL.md`, registered through `ctx.skills.register`):
  1. `home-assistant` — general rules: a quick "task → tool" reference
     (search/GetLiveContext/TurnOn/TurnOff/LightSet/ClimateSetTemperature/call_action/logs/
     repairs/history), home-map synchronization (zone → name → entity_id → domain cache),
     house overview, safety principles;
  2. `home-assistant-diagnostics` — diagnostics: integrations, entities, logs, repairs,
     history, energy, automation trace debugging;
  3. `home-assistant-control` — safe control: entity search in 1–2 calls, quick actions
     (TurnOn/Off, LightSet, ClimateSetTemperature), confirmation of dangerous actions,
     post-checks;
  4. `home-assistant-automation` — automations, scripts, scenes, blueprints and traces; edits
     only after agreement, targeted reload and rollback; refers to
     `home-assistant-best-practices` before editing;
  5. `home-assistant-best-practices` — Home Assistant best practices (upstream
     [homeassistant-ai/skills](https://github.com/homeassistant-ai/skills), MIT): native
     triggers/conditions, helpers, modes, entity_id, backups, Matter, AppDaemon, dashboards +
     a `references/` catalog (16 files), agent-readable through the skill's resourceBase.

## Installation

From npm:

```bash
dsh plugin --profile web add @sh4de/dsh-home-assistant
```

Or from a local package directory:

```bash
dsh plugin --profile web add <path-to-package-directory>
```

## Setup

1. Create a long-lived access token in Home Assistant:
   **Settings → Security → Long-lived access tokens** (for example, name it `dsh`).
2. Open the **Home Assistant** panel in DSH Go (session tab or **Features**) and press
   **Configure URL** — enter `http://<ha>:8123/api/mcp` (or your own MCP endpoint
   address/port).
3. Press **Token** and paste the long-lived token. It is stored in credentials under the key
   `HA_MCP_TOKEN` (not in the config).
4. Optionally — an SSH upstream through [`@sh4de/dsh-mcp-hub`](https://www.npmjs.com/package/@sh4de/dsh-mcp-hub):
   - **Configure SSH host** — `user@host` of the jump host, port, identity file;
   - **Configure SSH target** — remote host/port of HA (usually `127.0.0.1:8123`) and enable
     SSH.

   SSH requires `@sh4de/dsh-mcp-hub` to be installed: without the hub the plugin uses only
   the direct URL.

## Configuration (cordis.patch.yml, the `home-assistant` row)

```yaml
config:
  enabled: true            # volatile
  url: ''                  # volatile; http://<ha>:8123/api/mcp
  ssh:                     # volatile
    enabled: false
    host: ''               # user@host of the jump host
    user: ''
    port: 0
    identityFile: ''
    remoteHost: ''         # HA as visible from the jump host
    remotePort: 8123
  toolLoading: 'on-demand' # volatile; eager | on-demand
  tokenKey: 'HA_MCP_TOKEN' # token key in credentials
  hubId: 'mcp-hub'         # dsh-mcp-hub settings namespace
```

## Limitations

- The **Connectors** tab shows only `mcp-server-*` profile rows: the SSH connector (hub
  entry) is visible in the MCP hub panel, not in Connectors.
- **OAuth is not supported** — Bearer token only (long-lived access token).
- Token input is a panel prompt form (values never appear in logs/config).
- Without `@sh4de/dsh-mcp-hub` the SSH upstream is unavailable (direct URL only); the plugin
  shows "SSH requires dsh-mcp-hub".
- With `enabled=false` or empty URL+SSH the plugin removes **only its own**
  `servers.home-assistant` entry from the hub (other entries are untouched).

## Security

- The token is never written to the config, the hub settings or the logs; configs carry only
  `${credential:HA_MCP_TOKEN}`.
- The panel shows URL and SSH parameters without secrets and only "token set/not set".
- **Remove token** clears `HA_MCP_TOKEN` in credentials.

## Tests

```bash
node --test test/*.test.mjs
```

Tests need no network and no real Host: fake `ctx`, `mcpManager`, `mcpHub`, `settings.mutate`
and `credentials` are used.
# Self-hosted account login

OpenAgents can authenticate web and desktop users against one OpenID Connect provider. The provider handles passwords and MFA. Workspace membership, roles, files and agent credentials stay in OpenAgents. Each provider account is identified by its issuer and subject. Use a stable issuer URL. Choose whether your deployment requires verified email or allows username-only sign-in.

## Configure a client

Register a confidential web client. Enable the authorization code flow, PKCE S256, client authentication with `client_secret_basic`, and RSA signing with RS256. Grant the scopes `openid profile` and, for verified-email sign-in, `email`. ID tokens must identify this client as the sole audience. Register exactly `<frontend-origin>/auth/oidc/callback`. Use HTTPS for the workspace and provider, or use the loopback HTTP addresses in the local example.

- **Keycloak.** The [example realm and Compose service](../operations/keycloak/) provision the client for a host-native OpenAgents instance. The provider can authenticate a username and password in either mode.
- **authentik.** Create an application with an OAuth2/OpenID provider, a confidential client, a signing certificate and the exact callback URI. Use the issuer value from its discovery document, including any trailing slash. For verified-email sign-in, map a verified email claim based on the provider's verification policy. See the [authentik provider guide](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/).

## Configure OpenAgents

| Setting | Where | Value |
| --- | --- | --- |
| `NEXT_PUBLIC_SELF_HOSTED_OIDC` | Frontend build | `1` |
| `NEXT_PUBLIC_API_URL` | Frontend build | Public API origin |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | Backend | `true` (default) requires a verified email. Set `false` for username-only sign-in. |
| `OIDC_ISSUER` | Backend | Exact issuer URL from discovery |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Backend | Confidential client credentials |
| `FRONTEND_BASE_URL`, `CORS_ORIGINS` | Backend | Browser origin including port |
| `WORKSPACE_SESSION_SECRET` | Backend | Persistent random signing key, e.g. generated with `openssl rand -hex 32` |

Keep credentials in a private environment file or a secrets manager. Rebuild the frontend after changing build settings. Apply `alembic upgrade head` in the backend environment before starting the new version. Migration 107 creates the OIDC identity bindings. The server and browser must both reach the configured issuer at the same canonical address.

### Username and password only

Set `OIDC_REQUIRE_VERIFIED_EMAIL=false` in the OpenAgents backend environment and restart the backend. In Keycloak, make email optional in the realm's user profile and turn off the realm's **Verify email** login requirement. The login page and password check are still provided by Keycloak. See the [Keycloak setup instructions](../operations/keycloak/README.md) for the realm settings.

OpenAgents identifies the account by the signed issuer and subject. An existing binding keeps its local user ID and workspace memberships. A new account receives an internal address under `oidc.invalid` for compatibility with the workspace data model. Its profile email at the provider cannot confer ownership or redeem invitations addressed to that email. A user can still claim an unowned workspace with its shared token. Changing the setting requires a fresh sign-in. After switching back to verified-email sign-in, Keycloak must assert a verified email. Users with an existing subject binding keep their local account and internal address.

### Start the services

For the host-native loopback example, use frontend `http://127.0.0.1:13001`, API `http://127.0.0.1:18001`, and issuer `http://127.0.0.1:18081/realms/openagents`.

For a container deployment with a reachable HTTPS issuer, set `API_URL`, `DB_PASSWORD`, `FRONTEND_BASE_URL`, the three `OIDC_*` settings and `WORKSPACE_SESSION_SECRET`. From the workspace directory, run the following with the same Compose project and database volume throughout. For an existing installation, back up PostgreSQL and files before applying the migration.

```sh
dc() { docker compose -f docker-compose.prod.yml -f docker-compose.oidc.yml "$@"; }
dc build backend frontend
dc up -d --wait db
dc run --rm --entrypoint alembic backend upgrade head
dc up -d backend frontend
```

The override publishes the web app on loopback port 13001 and the API on loopback port 18001. Route the two configured HTTPS origins to these ports in your reverse proxy. If the previous deployment used the stock nginx service, switch its routing as part of the cutover. The override only starts that service under the `legacy-proxy` profile. A container's loopback address refers to the container itself. Use the host-native instructions for the loopback-only Keycloak example.

## Sign in from the desktop launcher

Download **OpenAgents SSO** for your operating system and CPU from the [fork's releases](https://github.com/QinchengZhang/openagents/releases). This distribution uses a dedicated launcher profile, defaults to Keycloak / OIDC sign-in and includes the desktop Workspace bundle. Install subsequent desktop versions from the same releases page.

Build the launcher from this branch. From `packages/launcher`, run `npm ci` and `npm run build` after installing the dependencies in `workspace/frontend`. The build includes the Workspace view that runs inside Electron.

To produce the SSO installers locally after the build, run `npm run package:sso -- --mac dmg --x64` (or `--arm64`) on macOS, `npm run package:sso -- --win nsis --x64` on Windows, or `npm run package:sso -- --linux deb --x64` on Linux.

In **Settings → Network**, set **Workspace backend URL** to the Workspace API origin, set **Workspace website URL** to the public web origin and select **Keycloak / OIDC** for **Workspace sign-in**. For a shared deployment, use the corresponding HTTPS origins. Administrators can also supply the defaults below for a new launcher profile. These example values point at the local preview.

```sh
export OPENAGENTS_WORKSPACE_AUTH_MODE=oidc
export OPENAGENTS_WORKSPACE_API_BASE=http://127.0.0.1:18001
export OPENAGENTS_WORKSPACE_WEB_BASE=http://127.0.0.1:13001
```

In the backend, allow the Workspace web origin and `openagents://workspace` in `CORS_ORIGINS`. The OIDC Compose override sets both. Keycloak continues to use the web client's existing `/auth/oidc/callback` redirect URI.

Start sign-in from the launcher's **Workspace** tab. The launcher opens the configured Workspace site in the system browser. Approve signing in to the desktop app and use your normal Keycloak credentials. On success the launcher comes to the foreground and displays the signed-in workspace. When the browser already has a workspace session, it asks you to confirm which account to return to the app. Keep the launcher open during sign-in. If the five-minute request expires, start a new one from the launcher.

## Claim a token-created workspace

1. Open the workspace homepage and sign in with SSO. Check the displayed account.
2. Choose **Claim an existing workspace** (or visit `/claim`), enter the shared token for that workspace and submit. The API checks both the authenticated person and the workspace credential before assigning ownership.
3. Open the workspace and verify the owner role and existing content. Signing in by itself grants no access to another person's private workspace.

Signing out clears the OpenAgents browser session. The provider manages its own SSO session. After an explicit sign-out, the next sign-in asks the provider to authenticate again so you can switch accounts. The existing workspace session TTL and maximum renewal age apply after issuance. Changing providers or migrating previously signed-in identities requires an explicit account migration. Back up the database before changing identity bindings.

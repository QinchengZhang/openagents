# Self-hosted account login

OpenAgents can authenticate browser users against one OpenID Connect provider. The provider handles passwords and MFA. Workspace membership, roles, files and agent credentials stay in OpenAgents. Each provider account is identified by its issuer and subject. Use a stable issuer URL. Choose whether your deployment requires verified email or allows username-only sign-in.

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

## Claim a token-created workspace

1. Open the workspace homepage and sign in with SSO. Check the displayed account.
2. Choose **Claim an existing workspace** (or visit `/claim`), enter the shared token for that workspace and submit. The API checks both the authenticated person and the workspace credential before assigning ownership.
3. Open the workspace and verify the owner role and existing content. Signing in by itself grants no access to another person's private workspace.

Signing out clears the OpenAgents browser session. The provider manages its own SSO session. After an explicit sign-out, the next sign-in asks the provider to authenticate again so you can switch accounts. The existing workspace session TTL and maximum renewal age apply after issuance. Changing providers or migrating previously signed-in identities requires an explicit account migration. Back up the database before changing identity bindings.

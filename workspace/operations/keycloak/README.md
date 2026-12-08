# Keycloak for a local OpenAgents Workspace

This Compose project runs Keycloak 26.8.2 on the loopback address of a machine running the OpenAgents web app and backend. PostgreSQL stores identity data in a dedicated volume. Keycloak imports the `openagents` realm and a confidential `openagents-workspace` client. The client uses authorization code flow with S256 PKCE.

## Start Keycloak

From this directory, create the local settings. Set `FRONTEND_BASE_URL` to the origin the browser uses for OpenAgents, with no trailing slash. The example runs the web app on port 13001 and the OpenAgents API directly on the host on port 18001.

```sh
(
  umask 077
  set -C
  {
    printf 'FRONTEND_BASE_URL=http://127.0.0.1:13001\n'
    printf 'OIDC_CLIENT_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'KC_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'KC_BOOTSTRAP_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  } > .env
)
docker compose up -d
```

Set the OpenAgents backend's `OIDC_ISSUER` to `http://127.0.0.1:18081/realms/openagents`, `OIDC_CLIENT_ID` to `openagents-workspace`, and `OIDC_CLIENT_SECRET` and `FRONTEND_BASE_URL` to the matching values from `.env`. The backend and browser must both be able to reach the same issuer. Inside a Docker bridge network, 127.0.0.1 points to the individual container. Use a shared, resolvable HTTPS hostname when the backend runs in another container or on another machine.

Set `OIDC_REQUIRE_VERIFIED_EMAIL=false` in the OpenAgents backend environment so users can sign in with just their username and password. Restart the backend after changing the setting. Follow the [Workspace OIDC configuration guide](../../docs/self-hosted-oidc.md) to enable login in the frontend build, configure its API URL and set the backend's session signing secret. Check the [local realm discovery document](http://127.0.0.1:18081/realms/openagents/.well-known/openid-configuration) to confirm the issuer.

## Add a user

1. Sign in to the [local Keycloak admin console](http://127.0.0.1:18081/admin/) as `admin`, using the bootstrap password from `.env`.
2. Select the `openagents` realm. Under **Users → Create new user**, enter a username and click **Create**. Email, first name and last name are optional.
3. Under **Credentials**, set the user's initial password. A temporary password prompts the user to choose a new one at first sign-in.
4. Open OpenAgents and choose its SSO sign-in. Claim the existing workspace using the workspace token while signed in as the intended owner.

To test membership isolation, create a second user in the same realm. Sign in with the second username in a separate browser profile and check that the first user's claimed workspace is private.

## Operate the example

Use `docker compose down` to stop the identity services. The named database volume retains users and client settings. Startup import skips an existing realm. To change an existing client's redirect URI or secret, update the client in the admin console and synchronize the OpenAgents settings.

For an existing realm, select **Realm settings → Login** and turn off **Email as username**, **Login with email**, and **Verify email**. Under **Realm settings → User profile**, open each of `email`, `firstName`, and `lastName`, turn off **Required field**, and save. If **Authentication → Required actions → Verify Email** is a default action, disable its **Set as default action** setting for new users. These settings let a user sign in with a username and password on first login. Leave optional email addresses unverified until their ownership has been confirmed.

This loopback example uses Keycloak development mode. For a shared deployment, use Keycloak's production `start` mode, a stable HTTPS hostname, TLS or a trusted TLS-terminating reverse proxy, and private database connectivity. [Keycloak production configuration](https://www.keycloak.org/server/configuration-production)

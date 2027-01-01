# Reverse Proxy

This page will provide details on configuring a reverse proxy for SparkyFitness.

If using a proxy like Nginx Proxy Manager, ensure the following headers are configured:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
add_header X-Content-Type-Options "nosniff";
proxy_set_header X-Forwarded-Ssl on;
```

This sample can be found under [sample](https://github.com/CodeWithCJ/SparkyFitness/wiki/Sample-Setup)

If you want to rely on docker networking instead, choose the scheme ```http```, enter the container name ```sparkyfitness-frontend```
and port ```80```.Note: In order for docker networking to work, the Nginx Proxy Manager network has to be connected to the ```sparkyfitness-frontend``` container. You can find the name of your networks using ```docker network ls```, find the container name using ```docker container ls``` and connect them using ```docker network connect network container```.

## Requiring a client certificate (mTLS)

To accept only devices that hold a certificate you issued, see [Client Certificates (mTLS)](/mobile-app/client-certificates). It covers creating the certificate, the proxy settings for Caddy, Traefik, nginx and Nginx Proxy Manager, and importing it into the mobile app and the browser.

## Exposing only the live location page

[Live Location](/features/exercises/live-location) links must open for people without an account or a VPN. If the rest of SparkyFitness should stay private, publish only what that page needs:

| Path | Why |
| --- | --- |
| `/live` | The page |
| `/assets/` | Its scripts and styles |
| `/locales/` | Its texts |
| `/api/v2/live-share-public/` | Reads the position of one link |

For example, in a public nginx server block:

```nginx
location = /live                      { proxy_pass http://sparkyfitness-frontend:80; }
location /assets/                     { proxy_pass http://sparkyfitness-frontend:80; }
location /locales/                    { proxy_pass http://sparkyfitness-frontend:80; }
location /api/v2/live-share-public/   { proxy_pass http://sparkyfitness-frontend:80; }
location /                            { return 404; }
```

Add the headers from the top of this page: the limit on wrong guesses counts per visitor address, so it needs `X-Forwarded-For`. With this extra proxy in front of the bundled one, also set `SPARKY_FITNESS_TRUSTED_PROXY_HOPS=2`, or every visitor shares one address and one limit (see [Environment Variables](/install/environment-variables)).

Set `SPARKY_FITNESS_LIVE_SHARE_URL` to the public address of this host, for example `https://live.example.com`. Links are made from it. Leave `SPARKY_FITNESS_FRONTEND_URL` on your normal address, because invitations, password resets, sign-in and provider connections still use it. Without `SPARKY_FITNESS_LIVE_SHARE_URL` the links use `SPARKY_FITNESS_FRONTEND_URL`, so it then has to be a host that serves the whole app. The secret part of a link comes after `#`, which browsers do not send, so it does not appear in your proxy's logs.

With Cloudflare Access, add a **Bypass** policy for these four paths. With client certificates, do not require one for them.

## Web application firewalls

Some firewalls refuse a request that holds too many values. CrowdSec AppSec does this from version 1.8.3, with a limit of 1,000, and a synced workout with a GPS route can hold tens of thousands. The sync then fails with a `403`, and the CrowdSec log shows `too_many_args`.

Update both the server and the mobile app first. Current versions send long routes and heart rate in a compact form, which keeps normal syncs under the limit.

A few unusually large items can still go over it, because they cannot be split: one day with very many workouts, or one night of sleep with hundreds of stage changes. If a sync still fails after updating, or you cannot update yet, allow large requests on the two upload addresses only. Add this to your CrowdSec AppSec configuration file and restart CrowdSec:

```yaml
pre_eval:
  - filter: req.URL.Path in ["/api/health-data", "/api/generic-health/samples"]
    apply:
      - AllowProtocolError(ProtocolErrorTooManyArgs)
```

CrowdSec does not inspect the values past its limit in those requests. All other addresses keep the normal limit.

## Running behind Cloudflare Tunnel + Cloudflare Access

SparkyFitness has its own login, so Cloudflare Access adds a second authentication layer in front of the app. These settings keep the two working together:

1. **Set a generous Access session duration.** In your Cloudflare Access application settings, increase "Session Duration" (e.g. to 1 week or 1 month). In a browser, Access always uses its interactive login redirect the first time and after this duration expires — that's expected and can't be skipped for browser traffic. A longer duration just makes it infrequent.
2. **For the mobile app or any other non-browser client** (scripts, monitoring, backend integrations) that calls the API directly without a browser to complete Access's login redirect, create a Cloudflare Access **service token** and have the client send `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers with the token's values on every request. This does not apply to Chrome or other browsers — service tokens are for clients that can attach fixed headers, which an interactive browser session cannot do.
3. **If your frontend and backend are on different hostnames** (a split-origin setup, not the default single-container deployment), set `SPARKY_FITNESS_EXTRA_TRUSTED_ORIGINS` on the server to the public frontend hostname so the backend's CORS check accepts it — see [Environment Variables](/install/environment-variables). The frontend's nginx also sends `Access-Control-Allow-Origin` for `manifest.json` and `/locales/*` based on `SPARKY_FITNESS_FRONTEND_URL`.

import axios from 'axios';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { getProxyForUrl } from 'proxy-from-env';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { log } from '../config/logging.js';
import { isGuardedAgent } from './guardedAgents.js';

interface ProxyAgentPair {
  http: HttpProxyAgent<string>;
  https: HttpsProxyAgent<string>;
}

// Agents own connection pools, so reuse one pair per proxy URL.
const agentCache = new Map<string, ProxyAgentPair>();

function agentsFor(proxyUrl: string): ProxyAgentPair {
  let agents = agentCache.get(proxyUrl);
  if (!agents) {
    agents = {
      http: new HttpProxyAgent(proxyUrl),
      https: new HttpsProxyAgent(proxyUrl),
    };
    agentCache.set(proxyUrl, agents);
  }
  return agents;
}

function redactProxyUrl(proxyUrl: string): string {
  try {
    const url = new URL(proxyUrl);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '<unparseable proxy URL>';
  }
}

/**
 * Routes the server's outbound HTTP(S) requests through the proxy named by
 * the standard HTTP_PROXY / HTTPS_PROXY / NO_PROXY environment variables.
 * No-op when none are set. Must run after the environment is loaded and
 * before any outbound request is made.
 */
function configureOutboundProxy() {
  const proxyUrl =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;
  if (!proxyUrl) {
    return;
  }

  // Native fetch: undici's env-aware dispatcher honors HTTP(S)_PROXY and
  // NO_PROXY per request and tunnels HTTPS targets via CONNECT.
  setGlobalDispatcher(new EnvHttpProxyAgent());

  // Axios: its built-in proxy handling cannot tunnel HTTPS targets, so
  // disable it and attach CONNECT-capable agents per request instead.
  // getProxyForUrl returns '' for NO_PROXY matches, leaving those direct.
  axios.defaults.proxy = false;
  axios.interceptors.request.use((config) => {
    // A request that brings agents resolving through an outbound URL guard
    // keeps them and connects directly: the proxy would resolve the name
    // itself, so the guard would no longer see it.
    if (isGuardedAgent(config.httpAgent) || isGuardedAgent(config.httpsAgent)) {
      return config;
    }
    const requestProxy = getProxyForUrl(axios.getUri(config));
    if (requestProxy) {
      const agents = agentsFor(requestProxy);
      config.httpAgent = agents.http;
      config.httpsAgent = agents.https;
    }
    return config;
  });

  log('info', `Outbound proxy enabled via ${redactProxyUrl(proxyUrl)}`);
}

export { configureOutboundProxy };

import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';

// Agents that resolve names through an outbound URL guard. The outbound proxy
// interceptor (utils/outboundProxy.ts) leaves these in place: a proxy would
// resolve the name itself, past the guard, so a guarded request connects
// directly instead.
const guarded = new WeakSet<object>();

interface GuardedAgentPair {
  httpAgent: http.Agent;
  httpsAgent: https.Agent;
}

/** HTTP and HTTPS agents that resolve every connection through `lookup`. */
export function createGuardedAgents(
  lookup: net.LookupFunction
): GuardedAgentPair {
  const httpAgent = new http.Agent({ lookup });
  const httpsAgent = new https.Agent({ lookup });
  guarded.add(httpAgent);
  guarded.add(httpsAgent);
  return { httpAgent, httpsAgent };
}

/** True for an agent made by createGuardedAgents. */
export function isGuardedAgent(agent: unknown): boolean {
  return typeof agent === 'object' && agent !== null && guarded.has(agent);
}

import officialHandler from "@astrojs/cloudflare/entrypoints/server";
import { handleAgentRequest } from "./lib/agent-http.ts";
import { guardAdmin, isProtectedFamily, protectResponse } from "./lib/admin/auth.ts";
import { handleStatusOverride } from './pages/api/status-override';
import { handleAnalytics } from './pages/api/analytics';
import { handleCronCheckLinks } from './pages/api/cron-check-links';
import { applySecurityHeaders } from "./lib/security-headers.ts";
import { runProposalRunner } from './lib/admin/proposal-runner';
import { IS_LAB } from './lib/lab-flag.ts';
import { canonicalRedirect } from './lib/seo.ts';

async function dispatch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
  // Dispatch the single endpoint implementations before Astro's slash redirects.
  const path = new URL(request.url).pathname.replace(/\/$/, '');
  if (path === '/api/status-override') return handleStatusOverride(request, env);
  if (path === '/api/analytics') return handleAnalytics(request);
  if (path === '/api/cron-check-links') return handleCronCheckLinks(request);
  if (isProtectedFamily(new URL(request.url).pathname)) {
    const auth = await guardAdmin(request, env);
    if (auth.response) return auth.response;
    const props = { ...(context.props as Record<string, unknown>), adminIdentity: auth.identity };
    const scopedContext = new Proxy(context, { get(target, key) {
      if (key === 'props') return props;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    return protectResponse(request, await officialHandler.fetch(request, env, scopedContext));
  }
  // Las páginas prerenderizadas pueden servirse directamente desde ASSETS.
  if (IS_LAB && !path.startsWith('/api/') && ['GET', 'HEAD'].includes(request.method)) {
    const redirect = canonicalRedirect(new URL(request.url));
    if (redirect) return redirect;
  }
  return handleAgentRequest(request, env, context, (delegatedRequest, delegatedEnv, delegatedContext) =>
    officialHandler.fetch(delegatedRequest, delegatedEnv, delegatedContext),
  );
}

const worker = {
  // Todas las respuestas dinámicas pasan por aquí; los assets estáticos llevan
  // las mismas cabeceras desde public/_headers (tocar ambos sitios).
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    return applySecurityHeaders(await dispatch(request, env, context));
  },
  async scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
    context.waitUntil(runProposalRunner(env).catch((error) => {
      console.error(JSON.stringify({ event: 'proposal_runner_failed', error: error instanceof Error ? error.message : String(error) }));
    }));
  },
};

export default worker;

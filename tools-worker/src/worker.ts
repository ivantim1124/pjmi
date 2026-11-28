import { checkVpn } from '../../security/network-guard';

type AssetFetcher = {
  fetch(request: Request): Promise<Response>;
};

export type Env = {
  ASSETS: AssetFetcher;
  BLOCK_NON_TW_SITE?: string;
};

type WorkerRequest = Request & { cf?: { country?: string | null } };
type WorkerContext = {
  waitUntil(promise: Promise<unknown>): void;
};

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "connect-src 'self'",
  "font-src 'self' https://fonts.gstatic.com",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "worker-src 'self' blob:",
  'upgrade-insecure-requests',
].join('; ');

const withSecurityHeaders = (response: Response, request: Request, pathname: string): Response => {
  const headers = new Headers(response.headers);
  if (!headers.has('content-security-policy')) {
    headers.set('content-security-policy', CONTENT_SECURITY_POLICY);
  }
  headers.set('cross-origin-opener-policy', 'same-origin');
  headers.set('cross-origin-resource-policy', 'same-origin');
  headers.set('permissions-policy', 'camera=(), geolocation=(), microphone=(), payment=(), usb=()');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('x-permitted-cross-domain-policies', 'none');
  headers.set('x-pjmi-network-guard', 'vpn-v1');

  if (pathname === '/' || pathname === '/index.html') {
    headers.set('cache-control', 'no-store, no-cache, max-age=0, must-revalidate');
    headers.set('cloudflare-cdn-cache-control', 'no-store');
  } else if (pathname.endsWith('.js') || pathname.endsWith('.mjs') || pathname.endsWith('.css')) {
    headers.set('cache-control', 'public, max-age=3600');
  }

  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const notTaiwanResponse = () =>
  new Response(
    `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>目前無法提供服務</title></head><body><main><h1>目前無法提供服務</h1><p>此網站目前只開放台灣地區使用。若你人在台灣仍看到這個畫面，請關閉 VPN 或代理後重新整理。</p></main></body></html>`,
    {
      status: 403,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow, noarchive',
      },
    },
  );

export default {
  async fetch(request: Request, env: Env, context: WorkerContext): Promise<Response> {
    if (isSensitivePath(new URL(request.url).pathname)) return sensitivePathResponse();
    const url = new URL(request.url);
    const pathname = url.pathname;

    try {
      if (request.url.length > 4096) {
        return withSecurityHeaders(new Response('Request URL is too large', { status: 414 }), request, pathname);
      }

      const method = request.method.toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        return withSecurityHeaders(
          new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } }),
          request,
          pathname,
        );
      }

      const vpnBlocked = await checkVpn(request, context);
      if (vpnBlocked) return withSecurityHeaders(vpnBlocked, request, pathname);

      if (env.BLOCK_NON_TW_SITE === '1') {
        const country = (request as WorkerRequest).cf?.country?.toUpperCase();
        if (country && country !== 'TW') {
          return withSecurityHeaders(notTaiwanResponse(), request, pathname);
        }
      }

      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status !== 404) {
        return withSecurityHeaders(assetResponse, request, pathname);
      }

      // Direct tool paths (/pdf, /timer, /stopwatch, etc.) render the shell HTML.
      if (!pathname.includes('.')) {
        const indexRequest = new Request(new URL('/', url).toString(), request);
        const indexResponse = await env.ASSETS.fetch(indexRequest);
        return withSecurityHeaders(indexResponse, request, '/');
      }

      return withSecurityHeaders(assetResponse, request, pathname);
    } catch {
      return withSecurityHeaders(new Response('Internal Server Error', { status: 500 }), request, pathname);
    }
  },
};
import { isSensitivePath, sensitivePathResponse } from '../../security/sensitive-paths';

/**
 * The URL the browser actually used, with Traefik's `X-Forwarded-*` headers
 * applied.
 *
 * Behind the proxy, `req.url` is the container's own address. Anything sent
 * back to the browser (a redirect) or compared with what the browser reports
 * (a WebAuthn origin) has to use the public one instead.
 */
export function effectiveRequestUrl(req: Request): URL {
    const requestUrl = new URL(req.url);

    const first = (value: string | null) => value?.split(',')[0].trim();

    const forwardedHost = first(req.headers.get('x-forwarded-host') || requestUrl.host);
    const forwardedPort = first(req.headers.get('x-forwarded-port') || requestUrl.port);
    const forwardedProt = first(
        req.headers.get('x-forwarded-proto') || requestUrl.protocol.replace(':', ''),
    )
        ?.replace(/:$/, '')
        .toLowerCase();

    if (forwardedHost) {
        requestUrl.host = forwardedHost;
    }

    if (forwardedPort && !forwardedHost?.includes(':')) {
        requestUrl.port = forwardedPort;
    }

    if (forwardedProt === 'http' || forwardedProt === 'https') {
        requestUrl.protocol = `${forwardedProt}:`;
    }

    return requestUrl;
}

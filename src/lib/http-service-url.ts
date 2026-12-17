/**
 * The address of one HTTP service on a node: `https://{short id}.{proxy domain}`.
 *
 * A node can expose several HTTP services, so the address names the service,
 * not the node. The short id is the service's own id when that is already short
 * (every id minted since services moved to ten-hex nanoids) and the first ten
 * hex digits of it when it is an older UUID. This must stay identical to
 * `Service::short_id` in `phirepass-rs/common/src/protocol/settings.rs`: the
 * relay routes on that label, so a mismatch is a link to a 404.
 *
 * The legacy `{node id}.{domain}` address still works and still opens the
 * node's first HTTP service; it is simply no longer what the dashboard links to.
 */

const DEFAULT_PROXY_DOMAIN = 'http.proxy.phirepass.com';

export const SHORT_SERVICE_ID_LENGTH = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The label `{label}.{domain}` an HTTP service is reached at. */
export function shortServiceId(serviceId: string): string {
    const id = serviceId.trim().toLowerCase();
    return UUID.test(id) ? id.replace(/-/g, '').slice(0, SHORT_SERVICE_ID_LENGTH) : id;
}

/** The domain proxied services hang off, as the browser sees it. */
export function publicProxyDomain(): string {
    return process.env.NEXT_PUBLIC_HTTP_PROXY_DOMAIN || DEFAULT_PROXY_DOMAIN;
}

export function httpServiceUrl(serviceId: string, domain: string = publicProxyDomain()): string {
    return `https://${shortServiceId(serviceId)}.${domain}`;
}

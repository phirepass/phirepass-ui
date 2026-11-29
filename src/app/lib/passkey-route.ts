import { isAuthFailure, unauthorizedResponse } from './mfa-outcome';
import { PasskeyError } from './passkeys';

/** A JSON response with any number of `Set-Cookie` values. */
export function jsonWithCookies(data: unknown, status: number, cookies: string[] = []): Response {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    for (const cookie of cookies) headers.append('Set-Cookie', cookie);
    return new Response(JSON.stringify(data), { status, headers });
}

/**
 * The response for anything a passkey route throws: a {@link PasskeyError}
 * keeps its own message and status, an expired session is a 401, and anything
 * else is logged and becomes a plain 500.
 */
export async function passkeyFailure(
    error: unknown,
    req: Request,
    cookies: string[] = [],
): Promise<Response> {
    if (error instanceof PasskeyError) {
        return jsonWithCookies({ error: error.message }, error.status, cookies);
    }

    if (isAuthFailure(error)) return unauthorizedResponse();

    console.warn(`[server][${req.method.toLowerCase()}][${req.url}]`, error);
    return jsonWithCookies({ error: 'Server error' }, 500, cookies);
}

/** The `response` field of a JSON body, if it looks like a WebAuthn credential. */
export function readCredential<T>(body: unknown): T | null {
    if (typeof body !== 'object' || body === null) return null;
    const response = (body as { response?: unknown }).response;
    if (typeof response !== 'object' || response === null) return null;
    if (typeof (response as { id?: unknown }).id !== 'string') return null;
    return response as T;
}

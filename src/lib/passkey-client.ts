import { WebAuthnError } from '@simplewebauthn/browser';

/**
 * Whether a WebAuthn failure is just the person closing the system sheet (or
 * the browser timing it out), which is not worth an error message.
 *
 * Browsers report a cancel as `NotAllowedError`. SimpleWebAuthn passes that
 * through as a `WebAuthnError` with the original exception as its `cause`.
 */
export function wasCancelled(error: unknown): boolean {
    const cause = error instanceof WebAuthnError ? (error as Error & { cause?: unknown }).cause : error;

    if (error instanceof WebAuthnError && error.code === 'ERROR_CEREMONY_ABORTED') return true;

    return (
        cause instanceof DOMException &&
        (cause.name === 'NotAllowedError' || cause.name === 'AbortError')
    );
}

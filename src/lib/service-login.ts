/**
 * Sending a service's login policy (PHSS-SEC-004) through the channel.
 *
 * `create_service` / `update_service` gained two trailing arguments,
 * `allowed_users` and `deny_root`, in the phirepass-channel release that
 * carries phirepass-rs #172. They are called through a loose signature so this
 * compiles against the channel pinned in package.json either side of that
 * release; an older channel ignores the extra arguments, and the agent keeps
 * whatever policy the service already had.
 */

type LooseServiceCall = (...args: unknown[]) => void;

export interface LoginFields {
    allowedUsers: string[];
    denyRoot: boolean;
}

export function createServiceWithLogin(
    channel: { create_service: unknown },
    args: [nodeId: string, kind: string, name: string | null, host: string, port: number,
        username: string | null, password: string | null, scheme: string | null],
    login: LoginFields,
): void {
    (channel.create_service as LooseServiceCall).call(channel, ...args, null, login.allowedUsers, login.denyRoot);
}

export function updateServiceWithLogin(
    channel: { update_service: unknown },
    args: [nodeId: string, serviceId: string, kind: string, name: string | null, host: string, port: number,
        username: string | null, password: string | null, scheme: string | null],
    login: LoginFields,
): void {
    (channel.update_service as LooseServiceCall).call(channel, ...args, null, login.allowedUsers, login.denyRoot);
}

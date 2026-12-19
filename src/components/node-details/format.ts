/**
 * How the node details popup writes numbers. Import-free so `node --test` can
 * check it, and shared by the card, which shows a few of the same figures.
 */

/** What "Hide addresses" shows in place of an address. */
export const HIDDEN = '••••••••';

/** "42s", "5m 3s", "3h 12m", "12d 4h". */
export function formatDuration(totalSeconds: number): string {
    const seconds = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ${minutes % 60}m`;
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h`;
}

/** "0 B", "512 B", "1.50 KB", "15.4 GB", "897 GB". Binary units, as the agent counts. */
export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const unitIndex = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const value = bytes / Math.pow(1024, unitIndex);
    if (unitIndex === 0) return `${Math.round(value)} B`;
    return `${value.toFixed(value < 10 ? 2 : value < 100 ? 1 : 0)} ${units[unitIndex]}`;
}

export function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, value));
}

/** A UUID as its first and last four: "7c0e…41d2". Anything shorter is left alone. */
export function shortId(id: string): string {
    const plain = id.replace(/-/g, '');
    return plain.length > 12 ? `${plain.slice(0, 4)}…${plain.slice(-4)}` : id;
}

/** "SSH · SFTP · HTTP ×2", in the card's order; "None" when there is nothing. */
export function serviceSummary(services: Record<string, number> | undefined | null): string {
    const counts = new Map<string, number>();
    for (const [kind, count] of Object.entries(services ?? {})) {
        const key = kind.trim().toUpperCase().replace(/[\s_-]+/g, '');
        if (count > 0) counts.set(key, (counts.get(key) ?? 0) + count);
    }
    const order = ['SSH', 'SFTP', 'RDP', 'HTTP'];
    const kinds = [...counts.keys()].sort((a, b) => {
        const ia = order.indexOf(a), ib = order.indexOf(b);
        return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib) || a.localeCompare(b);
    });
    if (kinds.length === 0) return 'None';
    return kinds.map((k) => (counts.get(k)! > 1 ? `${k} ×${counts.get(k)}` : k)).join(' · ');
}

/** A version note's tone as a chip's tone. */
export function noteTone(tone: string): 'ok' | 'warn' | 'vi' {
    return tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'vi';
}

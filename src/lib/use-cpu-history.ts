'use client';

import { useSyncExternalStore } from 'react';

import type { TunnelNode } from '@/types/node';

import { appendSamples, parseStoredHistory, type CpuHistory, type CpuSample } from './cpu-history';

/**
 * The browser-side CPU history (see `cpu-history.ts`), as a tiny external
 * store: one module-level value, written by the nodes poll, read by any card.
 */

const STORAGE_KEY = 'phirepass-cpu-history';
const EMPTY: readonly CpuSample[] = [];

let history: CpuHistory | null = null;
const listeners = new Set<() => void>();

function current(): CpuHistory {
    if (history === null) {
        let raw: string | null = null;
        try {
            raw = window.sessionStorage.getItem(STORAGE_KEY);
        } catch {
            // Storage blocked (private mode, sandboxed frame): start empty.
        }
        history = parseStoredHistory(raw, Date.now());
    }
    return history;
}

/** Record one poll's readings. Call with the list `/api/nodes` just returned. */
export function recordCpuSamples(nodes: readonly TunnelNode[], now = Date.now()): void {
    if (typeof window === 'undefined') return;
    const previous = current();
    const next = appendSamples(previous, nodes, now);
    if (next === previous) return;
    history = next;
    try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Full or blocked: the in-memory line still works for this page.
    }
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The samples for one node (or `FLEET_KEY`), oldest first. */
export function useCpuHistory(key: string): readonly CpuSample[] {
    return useSyncExternalStore(
        subscribe,
        () => current()[key] ?? EMPTY,
        () => EMPTY,
    );
}

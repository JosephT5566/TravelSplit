"use client";

import { useCallback, useEffect, useState } from "react";
import { appendTodoCategories, readTodoCategoryOrder } from "@/src/utils/todoCategoryOrder";

const memoryOrders = new Map<string, string[]>();
const EMPTY_ORDER: readonly string[] = [];

export function useTodoCategoryOrder(key: string | null, categories: readonly string[]) {
    const [saved, setSaved] = useState<{ key: string; order: string[] } | null>(null);
    const order = key && saved?.key === key ? saved.order : EMPTY_ORDER;

    useEffect(() => {
        if (!key) return;
        let stored = memoryOrders.get(key);
        if (!stored) {
            try {
                stored = readTodoCategoryOrder(window.localStorage, key);
            } catch {
                stored = [];
            }
        }
        setSaved({ key, order: stored });
    }, [key]);

    const save = useCallback((next: string[]) => {
        if (!key) return;
        memoryOrders.set(key, next);
        setSaved({ key, order: next });
        try {
            window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
            // The in-memory order remains usable for this session.
        }
    }, [key]);

    useEffect(() => {
        if (!order.length) return;
        const next = appendTodoCategories(order, categories);
        if (next.length !== order.length) save(next);
    }, [order, categories, save]);

    return { order, save };
}

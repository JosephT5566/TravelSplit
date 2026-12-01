import { useState } from "react";
import type { TodoOutboxPatch } from "../../src/utils/todoOutbox.ts";
import type { TodoItem } from "../../src/types.ts";

const fixture: TodoItem[] = ["Travel", "Shopping", ""].map((category, index) => ({
    id: String(index),
    ownerEmail: "me@example.test",
    text: `Todo ${index}`,
    category,
    checked: false,
    createdAt: `2026-01-0${index + 1}`,
    updatedAt: `2026-01-0${index + 1}`,
}));

export function useTodoView(sheetId: string, ownerEmail: string) {
    const [items, setItems] = useState(fixture);
    return {
        items: sheetId === "empty" ? [] : ownerEmail.startsWith("me@") ? items : fixture,
        status: "success",
        statusById: {},
        errorById: {},
        sync: {
            entries: [],
            inflight: false,
            authExpired: false,
            persistent: true,
            nextRetryAt: null,
            droppedCount: 0,
        },
        create: async (text: string, category: string, checked: boolean, link: string) => {
            setItems((current) => [...current, {
                id: "new", ownerEmail, text, category, checked, link,
                createdAt: "2026-01-04", updatedAt: "2026-01-04",
            }]);
        },
        update: async (id: string, patch: TodoOutboxPatch) => {
            setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
        },
        renameCategory: async (from: string, to: string) => {
            setItems((current) => current.map((item) => item.category === from ? { ...item, category: to } : item));
            return 1;
        },
    };
}

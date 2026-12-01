"use client";

import { useId, type KeyboardEventHandler } from "react";
import { ExternalLink } from "lucide-react";
import type { TodoItem } from "@/src/types";
import { TODO_LINK_ERROR, validateTodoLink } from "@/src/utils/todoLink";

export function TodoLinkInput({ value, invalid, disabled, onChange, onKeyDown }: {
    value: string;
    invalid: boolean;
    disabled: boolean;
    onChange: (value: string) => void;
    onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}) {
    const id = useId();
    return (
        <div className="mt-2 min-w-0">
            <label htmlFor={id} className="text-xs font-semibold">連結（選填）</label>
            <input
                id={id}
                type="text"
                inputMode="url"
                autoComplete="off"
                value={value}
                disabled={disabled}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={onKeyDown}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? `${id}-error` : undefined}
                className="block min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-primary"
            />
            {invalid && <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-700 forest:text-red-200">{TODO_LINK_ERROR}</p>}
        </div>
    );
}

export function TodoExternalLink({ item }: { item: TodoItem }) {
    const link = validateTodoLink(item.link);
    if (!link) return null;
    return (
        <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`開啟「${item.text}」的連結（新分頁）`}
            className="grid size-11 shrink-0 place-items-center rounded-xl text-primary hover:bg-background focus-visible:outline-2 focus-visible:outline-primary"
        >
            <ExternalLink aria-hidden="true" className="size-4" />
        </a>
    );
}

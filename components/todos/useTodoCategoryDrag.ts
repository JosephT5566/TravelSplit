"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

type Gesture = {
    id: number;
    category: string;
    x: number;
    y: number;
    timer: number;
    active: boolean;
};

export function useTodoCategoryDrag(onMove: (from: string, to: string) => void) {
    const gesture = useRef<Gesture | null>(null);
    const [dragging, setDragging] = useState<string | null>(null);
    const [target, setTarget] = useState<string | null>(null);

    useEffect(() => () => window.clearTimeout(gesture.current?.timer), []);

    const reset = () => {
        window.clearTimeout(gesture.current?.timer);
        gesture.current = null;
        setDragging(null);
        setTarget(null);
    };

    const targetAt = (event: PointerEvent<HTMLButtonElement>) => {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const group = hit?.closest<HTMLElement>("[data-todo-category]");
        const card = event.currentTarget.closest("[data-todo-category-list]");
        return group?.closest("[data-todo-category-list]") === card
            ? group?.dataset.todoCategory || null
            : null;
    };

    return {
        dragging,
        target,
        handleProps: (category: string) => ({
            onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
            onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
                if (!event.isPrimary || event.button !== 0 || gesture.current) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                const next: Gesture = {
                    id: event.pointerId,
                    category,
                    x: event.clientX,
                    y: event.clientY,
                    active: false,
                    timer: window.setTimeout(() => {
                        next.active = true;
                        setDragging(category);
                        setTarget(category);
                    }, 350),
                };
                gesture.current = next;
            },
            onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
                const current = gesture.current;
                if (current?.id !== event.pointerId) return;
                if (current.active) {
                    setTarget(targetAt(event));
                } else if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8) {
                    reset();
                }
            },
            onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
                const current = gesture.current;
                if (current?.id !== event.pointerId) return;
                const destination = current.active ? targetAt(event) : null;
                reset();
                if (destination && destination !== current.category) {
                    onMove(current.category, destination);
                }
            },
            onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => {
                if (gesture.current?.id === event.pointerId) reset();
            },
            onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
                if (gesture.current?.id === event.pointerId) reset();
            },
        }),
    };
}

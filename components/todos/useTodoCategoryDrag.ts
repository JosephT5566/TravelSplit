"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

type Gesture = {
    id: number;
    category: string;
    x: number;
    y: number;
    timer: number;
    active: boolean;
    target: HTMLButtonElement | null;
};

function scrollParent(start: Element | null): Element {
    let node: Element | null = start;
    while (node && node !== document.body) {
        const style = window.getComputedStyle(node);
        if (
            /(auto|scroll|overlay)/.test(style.overflowY) &&
            node.scrollHeight > node.clientHeight
        ) {
            return node;
        }
        node = node.parentElement;
    }
    return document.scrollingElement ?? document.documentElement;
}

function scrollTowardPointer(event: PointerEvent<HTMLButtonElement>) {
    const scroller = scrollParent(
        event.currentTarget.closest("[data-todo-category-list]"),
    );
    const rect =
        scroller instanceof Element
            ? scroller.getBoundingClientRect()
            : { top: 0, bottom: window.innerHeight };
    const edge = 48;
    const y = event.clientY;
    let delta = 0;
    if (y < rect.top + edge) {
        delta = y - (rect.top + edge);
    } else if (y > rect.bottom - edge) {
        delta = y - (rect.bottom - edge);
    }
    if (!delta) {
        return;
    }
    const step = Math.max(-24, Math.min(24, delta));
    if (
        scroller === document.scrollingElement ||
        scroller === document.documentElement ||
        scroller === document.body
    ) {
        window.scrollBy(0, step);
    } else {
        (scroller as HTMLElement).scrollTop += step;
    }
}

export function useTodoCategoryDrag(onMove: (from: string, to: string) => void) {
    const gesture = useRef<Gesture | null>(null);
    const [dragging, setDragging] = useState<string | null>(null);
    const [target, setTarget] = useState<string | null>(null);

    useEffect(() => () => window.clearTimeout(gesture.current?.timer), []);

    const reset = () => {
        const current = gesture.current;
        window.clearTimeout(current?.timer);
        if (current?.target?.hasPointerCapture(current.id)) {
            current.target.releasePointerCapture(current.id);
        }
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
                if (!event.isPrimary || event.button !== 0 || gesture.current) {
                    return;
                }
                // Delay capture and touch-action:none until the long-press
                // activates so a swipe from the handle can still scroll.
                const next: Gesture = {
                    id: event.pointerId,
                    category,
                    x: event.clientX,
                    y: event.clientY,
                    active: false,
                    target: event.currentTarget,
                    timer: window.setTimeout(() => {
                        const live = gesture.current;
                        if (!live || live.id !== next.id) {
                            return;
                        }
                        live.active = true;
                        try {
                            live.target?.setPointerCapture(live.id);
                        } catch {
                            // Pointer already released.
                        }
                        setDragging(category);
                        setTarget(category);
                    }, 350),
                };
                gesture.current = next;
            },
            onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
                const current = gesture.current;
                if (current?.id !== event.pointerId) {
                    return;
                }
                if (current.active) {
                    if (event.cancelable) {
                        event.preventDefault();
                    }
                    scrollTowardPointer(event);
                    setTarget(targetAt(event));
                    return;
                }
                if (
                    Math.hypot(event.clientX - current.x, event.clientY - current.y) >
                    8
                ) {
                    reset();
                }
            },
            onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
                const current = gesture.current;
                if (current?.id !== event.pointerId) {
                    return;
                }
                const destination = current.active ? targetAt(event) : null;
                reset();
                if (destination && destination !== current.category) {
                    onMove(current.category, destination);
                }
            },
            onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => {
                if (gesture.current?.id === event.pointerId && gesture.current.active) {
                    reset();
                }
            },
            onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
                if (gesture.current?.id === event.pointerId) {
                    reset();
                }
            },
        }),
    };
}

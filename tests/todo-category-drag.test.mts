import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { appendTodoCategories, moveTodoCategory, todoCategoryOrderKey } from "../src/utils/todoCategoryOrder.ts";
import { groupTodosByCategory } from "../src/utils/todoList.ts";

test("category drag waits for activation and saves and applies the completed order", async (t) => {
    const { window } = new JSDOM("<main></main>", {
        url: "https://tripsplit.test",
        pretendToBeVisual: true,
    });
    const globals = {
        window,
        document: window.document,
        MutationObserver: window.MutationObserver,
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
        Object.defineProperty(globalThis, name, { value, configurable: true });
    }
    t.after(() => {
        window.close();
        for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name);
    });

    // Resolve the storage hook's Next.js alias in the plain Node test runner.
    const aliases = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "@/src/utils/todoCategoryOrder") {
                return nextResolve(new URL("../src/utils/todoCategoryOrder.ts", import.meta.url).href, context);
            }
            return nextResolve(specifier, context);
        },
    });
    t.after(() => aliases.deregister());

    const { createRoot } = await import("react-dom/client");
    const { DndContext } = await import("@dnd-kit/core");
    const { useTodoCategoryDrag, useTodoCategoryDragGroup } =
        await import("../components/todos/useTodoCategoryDrag.ts");
    const { useTodoCategoryOrder } = await import("../src/hooks/useTodoCategoryOrder.ts");

    const items = [
        { id: "a", text: "Passport", category: "Travel", checked: false, createdAt: "2026-01-01" },
        { id: "b", text: "Snacks", category: "Shopping", checked: false, createdAt: "2026-01-02" },
        { id: "c", text: "Other", checked: false, createdAt: "2026-01-03" },
    ];
    const key = todoCategoryOrderKey("demo", "me@example.test");
    const starts: (string | number)[] = [];
    const main = window.document.querySelector("main");
    assert.ok(main);
    const root = createRoot(main);

    function Group({ category, index }: { category: string; index: number }) {
        const drag = useTodoCategoryDragGroup(category, !category);
        return h("section", {
            "data-category": category,
            ref: (node: HTMLElement | null) => {
                if (node) node.getBoundingClientRect = () => new window.DOMRect(0, index * 100, 200, 100);
                drag.setGroupRef(node);
            },
        }, category ? h("button", { ref: drag.setHandleRef, ...drag.listeners }, category) : "未分類");
    }

    function List() {
        const { order, save } = useTodoCategoryOrder(key, ["Travel", "Shopping"]);
        const groups = groupTodosByCategory(items, order);
        const namedKeys = groups.map(({ key }) => key).filter(Boolean);
        const drag = useTodoCategoryDrag((from, to) => {
            save(moveTodoCategory(appendTodoCategories(order, namedKeys), from, to, namedKeys));
        });
        return h(DndContext, {
            ...drag,
            autoScroll: false,
            onDragStart: ({ active }) => { starts.push(active.id); },
        }, groups.map(({ key }, index) => h(Group, { key, category: key, index })));
    }

    await act(async () => root.render(h(List)));
    const travel = main.querySelector<HTMLButtonElement>('[data-category="Travel"] button');
    assert.ok(travel);
    const stored = () => window.localStorage.getItem(key);
    const rendered = () => [...main.querySelectorAll<HTMLElement>("section")].map((node) => node.dataset.category);

    const pointer = (type: string, y: number, pointerType: string) =>
        act(async () => travel.dispatchEvent(new window.PointerEvent(type, {
            bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerType, clientX: 30, clientY: y,
        })));
    const touch = (type: string, y: number) => act(async () => {
        const event = new window.TouchEvent(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "touches", {
            value: type === "touchend" ? [] : [{ clientX: 30, clientY: y }],
        });
        travel.dispatchEvent(event);
    });

    try {
        await pointer("pointerdown", 30, "mouse");
        await pointer("pointermove", 34, "mouse");
        await pointer("pointerup", 34, "mouse");
        assert.deepEqual(starts, []);
        assert.equal(stored(), null);

        // Real touch input also emits pointerdown before touchstart.
        await pointer("pointerdown", 30, "touch");
        await touch("touchstart", 30);
        await pointer("pointermove", 140, "touch");
        await touch("touchmove", 140);
        await touch("touchend", 140);
        await pointer("pointerup", 140, "touch");
        assert.deepEqual(starts, []);
        assert.equal(stored(), null);

        await pointer("pointerdown", 30, "touch");
        await touch("touchstart", 30);
        await touch("touchmove", 34);
        assert.deepEqual(starts, []);
        await act(async () => delay(320));
        assert.deepEqual(starts, ["Travel"]);
        await touch("touchmove", 140);
        assert.equal(stored(), null);
        await touch("touchend", 140);
        await pointer("pointerup", 140, "touch");
        assert.equal(stored(), '["Shopping","Travel"]');
        assert.deepEqual(rendered(), ["Shopping", "Travel", ""]);

        await pointer("pointerdown", 140, "mouse");
        await pointer("pointermove", 120, "mouse");
        await pointer("pointermove", 30, "mouse");
        await pointer("pointerup", 30, "mouse");
        assert.deepEqual(starts, ["Travel", "Travel"]);
        assert.equal(stored(), '["Travel","Shopping"]');
        assert.deepEqual(rendered(), ["Travel", "Shopping", ""]);
    } finally {
        await act(async () => root.unmount());
    }
});

import { offsetPointerForCollapse } from "../components/todos/useTodoCategoryDrag.ts";

test("offsetPointerForCollapse maps a post-collapse finger back onto the jumped header", () => {
    assert.equal(offsetPointerForCollapse(null, 160), null);
    assert.deepEqual(offsetPointerForCollapse({ x: 20, y: 226 }, 0), { x: 20, y: 226 });
    // Header jumped from 204 to 44 (offset 160); finger still at 226 should hit y=66.
    assert.deepEqual(offsetPointerForCollapse({ x: 20, y: 226 }, 160), { x: 20, y: 66 });
});

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { act, Fragment, createElement as h } from "react";
import ts from "typescript";

const repo = new URL("../", import.meta.url);

test("my list accordion, sortable drag, and add drawer", async (t) => {
    const { window } = new JSDOM("<main></main>", {
        url: "https://tripsplit.test",
        pretendToBeVisual: true,
    });
    window.HTMLElement.prototype.scrollIntoView = () => {};
    Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    const globals = {
        window,
        document: window.document,
        navigator: window.navigator,
        HTMLElement: window.HTMLElement,
        HTMLInputElement: window.HTMLInputElement,
        Node: window.Node,
        NodeFilter: window.NodeFilter,
        CustomEvent: window.CustomEvent,
        Event: window.Event,
        CSS: { escape: (value: string) => value },
        MutationObserver: window.MutationObserver,
        getComputedStyle: window.getComputedStyle.bind(window),
        requestAnimationFrame: window.requestAnimationFrame.bind(window),
        cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    const descriptors = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    for (const [name, value] of Object.entries(globals)) {
        Object.defineProperty(globalThis, name, { value, configurable: true });
    }
    t.after(() => {
        window.close();
        for (const [key, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    });

    // Compile the actual client components for Node. Only auth and the data hook
    // are replaced, so rendering, writes, DndContext and Vaul run as on the page.
    const aliases = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === "@/src/stores/AuthStore") {
                return nextResolve("data:text/javascript,export const useAuthActions = () => ({})", context);
            }
            if (specifier === "@/src/hooks/useTodoView") {
                return nextResolve(new URL("./fixtures/todo-list-view.mts", import.meta.url).href, context);
            }
            if (context.parentURL?.startsWith(repo.href) && !context.parentURL.includes("/node_modules/")) {
                if (specifier.endsWith(".css")) return nextResolve("data:text/javascript,export default {}", context);
                const base = specifier.startsWith("@/") ? new URL(specifier.slice(2), repo)
                    : specifier.startsWith(".") ? new URL(specifier, context.parentURL)
                    : null;
                if (base) {
                    for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
                        const url = pathToFileURL(fileURLToPath(base) + suffix);
                        if (existsSync(url)) return nextResolve(url.href, context);
                    }
                }
            }
            return nextResolve(specifier, context);
        },
        load(url, context, nextLoad) {
            if (url.startsWith(repo.href) && !url.includes("/node_modules/") && /\.tsx?$/.test(url)) {
                return {
                    shortCircuit: true,
                    format: "module",
                    source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
                        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext },
                    }).outputText,
                };
            }
            return nextLoad(url, context);
        },
    });
    t.after(() => aliases.deregister());

    const { createRoot } = await import("react-dom/client");
    const { TodoList } = await import("../components/todos/TodoList.tsx");
    const { ToastProvider, ToastViewport } = await import("../components/ui/toast.tsx");
    const root = createRoot(window.document.querySelector("main")!);
    const doc = window.document;
    const button = (name: string) => [...doc.querySelectorAll("button")].find(
        (el) => el.getAttribute("aria-label") === name || el.textContent?.trim() === name,
    );
    const click = async (el: HTMLElement | undefined | null) => {
        assert.ok(el);
        await act(async () => el.click());
    };
    const write = async (input: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        assert.ok(setter);
        await act(async () => {
            setter.call(input, value);
            input.dispatchEvent(new window.Event("input", { bubbles: true }));
        });
    };
    const render = (canEdit: boolean, sheetId = "demo") => act(async () => root.render(h(ToastProvider, {
        children: h(Fragment, {},
            h(TodoList, {
                sheetId, ownerEmail: canEdit ? "me@example.test" : "friend@example.test",
                canEdit, readOnlyTopAction: h("button", {}, "複製"),
            }),
            h(ToastViewport),
        ),
    })));
    const expanded = () => [...doc.querySelectorAll('h3 button[aria-expanded="true"]')]
        .map((el) => el.querySelector("span span")?.textContent);
    const header = (name: string) => [...doc.querySelectorAll<HTMLButtonElement>("h3 button")]
        .find((el) => el.querySelector("span span")?.textContent === name);
    const addSheet = () => doc.querySelector<HTMLElement>('[data-slot="todo-add-drawer"]');
    const escape = () => act(async () => {
        doc.activeElement?.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await delay(1);
    });
    const finishClose = async () => {
        const sheet = addSheet();
        assert.equal(sheet?.dataset.state ?? "closed", "closed");
        // jsdom computes Vaul's animation name but never emits animationend.
        await act(async () => {
            for (const element of doc.querySelectorAll<HTMLElement>("[data-vaul-drawer][data-state=closed], [data-vaul-overlay][data-state=closed]")) {
                const event = new window.Event("animationend", { bubbles: true });
                Object.defineProperty(event, "animationName", { value: window.getComputedStyle(element).animationName });
                element.dispatchEvent(event);
            }
        });
    };

    try {
        await render(true);
        assert.deepEqual(expanded(), []);
        const fab = button("新增待辦");
        assert.ok(fab);
        assert.ok(fab.classList.contains("fixed"));
        assert.equal(doc.querySelector('input[aria-label="新增待辦"]'), null);
        await click(header("Travel"));
        assert.deepEqual(expanded(), ["Travel"]);
        await click(header("未分類"));
        assert.deepEqual(expanded(), ["未分類"]);
        await click(header("未分類"));
        assert.deepEqual(expanded(), []);

        const bindLiveRects = () => {
            const topOf = (row: HTMLElement) => {
                let top = 0;
                for (const current of doc.querySelectorAll<HTMLElement>("[data-todo-category]")) {
                    if (current === row) return top;
                    const panel = current.parentElement?.querySelector("ul");
                    top += 44 + (panel && !panel.hidden ? 160 : 0);
                }
                return top;
            };
            for (const row of doc.querySelectorAll<HTMLElement>("[data-todo-category]")) {
                Object.defineProperty(row, "getBoundingClientRect", {
                    configurable: true,
                    value: () => new window.DOMRect(0, topOf(row), 200, 44),
                });
            }
        };
        await click(header("Travel"));
        bindLiveRects();
        const grip = button("長按拖曳「Shopping」，或用方向鍵移動");
        assert.ok(grip);
        const shoppingRow = doc.querySelector<HTMLElement>('[data-todo-category="Shopping"]');
        assert.ok(shoppingRow);
        const beforeTop = shoppingRow.getBoundingClientRect().top;
        const startY = beforeTop + 22;
        const touch = (type: string, y: number) => act(async () => {
            const event = new window.TouchEvent(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: 20, clientY: y }] });
            grip.dispatchEvent(event);
        });
        await touch("touchstart", startY);
        await act(async () => delay(320));
        assert.deepEqual(expanded(), []);
        assert.equal(fab.hidden, true);
        // After the open group above collapses, the finger is still at startY.
        // Collision uses the post-collapse offset so a move onto Travel still hits it.
        const travelRow = doc.querySelector<HTMLElement>('[data-todo-category="Travel"]');
        assert.ok(travelRow);
        const offsetY = beforeTop - shoppingRow.getBoundingClientRect().top;
        const dropY = travelRow.getBoundingClientRect().top + 20 + offsetY;
        await touch("touchmove", dropY);
        await touch("touchend", dropY);
        await act(async () => delay(60));
        assert.deepEqual(expanded(), []);
        assert.equal(fab.hidden, false);
        assert.equal(window.localStorage.getItem("tripsplit-todo-category-order::demo::me@example.test"), '["Shopping","Travel"]');

        await click(header("Travel"));
        await click(button("重新命名「Shopping」"));
        await write(doc.querySelector<HTMLInputElement>('input[aria-label="新分類名稱"]')!, "Supplies");
        await click(button("儲存"));
        assert.deepEqual(expanded(), ["Supplies"]);

        await click(fab);
        assert.ok(addSheet());
        assert.equal(fab.hidden, true);
        const text = addSheet()!.querySelector<HTMLInputElement>('input[aria-label="新增待辦"]')!;
        const link = addSheet()!.querySelector<HTMLInputElement>('input[inputmode="url"]')!;
        assert.ok(doc.activeElement === text, "text input has focus");
        await write(text, "Water");
        await click(button("Travel"));
        await write(link, "https://example.test/water");
        await click(button("新增"));
        assert.ok(addSheet());
        assert.deepEqual(expanded(), ["Travel"]);
        assert.equal(text.value, "");
        assert.equal(link.value, "");
        assert.equal(button("Travel")?.getAttribute("aria-pressed"), "true");
        assert.ok(doc.activeElement === text, "text input has focus");

        let confirms = 0;
        let allowDiscard = false;
        window.confirm = () => {
            confirms++;
            return allowDiscard;
        };
        await write(text, "Draft");
        await escape();
        assert.equal(confirms, 1);
        assert.ok(addSheet());
        await write(text, "");
        await write(link, "https://example.test/draft");
        await escape();
        assert.equal(confirms, 2);
        assert.ok(addSheet());
        await write(link, "");
        await escape();
        assert.equal(confirms, 2, "category alone does not require confirmation");
        await finishClose();
        await act(async () => delay(10));
        assert.ok(doc.activeElement === fab, "FAB has focus");

        await click(fab);
        await escape();
        assert.equal(confirms, 2, "empty drawer does not require confirmation");
        await finishClose();

        await click(fab);
        await write(addSheet()!.querySelector<HTMLInputElement>('input[aria-label="新增待辦"]')!, "Discard me");
        allowDiscard = true;
        await escape();
        assert.equal(confirms, 3);
        await finishClose();

        await click(button("編輯「Water」"));
        await click(button("清除為未分類"));
        await click(button("儲存"));
        assert.deepEqual(expanded(), ["未分類"]);

        await render(false);
        assert.deepEqual(expanded(), ["Travel", "Shopping", "未分類"]);
        assert.equal(button("新增待辦"), undefined);
        assert.ok(button("複製"));
        await click(header("Travel"));
        assert.deepEqual(expanded(), ["Shopping", "未分類"]);
        await click(header("Travel"));
        assert.deepEqual(expanded(), ["Travel", "Shopping", "未分類"]);
        await render(true);
        assert.deepEqual(expanded(), []);
        await click(header("Travel"));
        assert.deepEqual(expanded(), ["Travel"]);
        await render(true, "other-sheet");
        assert.deepEqual(expanded(), []);
        await render(true, "empty");
        assert.match(doc.body.textContent ?? "", /還沒有待辦事項/);
        await click(button("新增待辦"));
        assert.match(addSheet()?.textContent ?? "", /建立第一個分類/);
    } finally {
        await act(async () => root.unmount());
        // Radix restores focus and dispatches its unmount event on a timer.
        await act(async () => delay(10));
    }
});

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { act, useState, createElement as h } from "react";
import ts from "typescript";

const repo = new URL("../", import.meta.url);

test("expense calculator applies or discards edits inside the expense dialog", async (t) => {
    const { window } = new JSDOM("<main></main>", {
        url: "https://tripsplit.test",
        pretendToBeVisual: true,
    });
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

    const aliases = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier.startsWith("@/")) {
                for (const suffix of [".ts", ".tsx"]) {
                    const url = new URL(specifier.slice(2) + suffix, repo);
                    if (existsSync(url)) return nextResolve(url.href, context);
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
    const { ExpenseCalculator } = await import("../components/ExpenseCalculator.tsx");
    const { Dialog, DialogContent, DialogTitle } = await import("../components/ui/dialog.tsx");
    const doc = window.document;
    const root = createRoot(doc.querySelector("main")!);
    const submit = t.mock.fn((event: React.FormEvent) => event.preventDefault());
    function ExpenseForm() {
        const [amount, setAmount] = useState("450");
        return h(Dialog, { defaultOpen: true },
            h(DialogContent, { "aria-describedby": undefined },
                h(DialogTitle, null, "支出"),
                h("form", { onSubmit: submit },
                    h("input", { value: amount, readOnly: true }),
                    h(ExpenseCalculator, { amount, canApplyAmount: () => true, onApply: setAmount }),
                ),
            ),
        );
    }

    await act(async () => root.render(h(ExpenseForm)));
    const parent = doc.querySelector('[role="dialog"]')!;
    const trigger = parent.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!;
    async function click(label: string) {
        const button = [...doc.querySelectorAll("button")].find(el => el.textContent === label);
        assert.ok(button, label);
        await act(async () => button.click());
    }

    try {
        for (const action of ["套用金額", "取消", "Escape", "backdrop"]) {
            const applying = action === "套用金額";
            const initial = applying ? "450" : "570";
            await act(async () => trigger.click());
            const calculator = doc.querySelectorAll('[role="dialog"]')[1];
            assert.equal(doc.getElementById(calculator.getAttribute("aria-labelledby")!)?.textContent, "計算機");
            assert.ok(calculator.textContent?.includes("算式" + initial + "結果 "));
            for (const key of "+120") await click(key);
            assert.ok(calculator.textContent?.includes("算式" + initial + "+120"));
            if (applying) assert.equal(calculator.querySelector("[aria-live]")?.textContent, "結果 570");

            if (action === "Escape") {
                await act(async () => {
                    doc.activeElement!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
                });
            } else if (action === "backdrop") {
                const overlay = doc.querySelectorAll('[data-slot="dialog-overlay"]')[1];
                await act(async () => {
                    overlay.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
                });
            } else {
                await click(action);
            }
            // Radix restores focus on the next task after unmount.
            await act(async () => delay(0));
            assert.ok(parent.isConnected && !calculator.isConnected, action);
            assert.equal(parent.querySelector("input")?.value, "570");
            assert.ok(doc.activeElement === trigger, action);
            assert.equal(submit.mock.callCount(), 0);
        }
    } finally {
        await act(async () => root.unmount());
        await delay(0);
    }
});

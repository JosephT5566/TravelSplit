import assert from "node:assert/strict";
import { test } from "node:test";
import { validateTodoLink } from "../src/utils/todoLink.ts";
import { buildCopyCandidates, buildCopyItems } from "../src/utils/todoCopy.ts";
import { formatTodosAsMarkdown } from "../src/utils/todoMarkdown.ts";
import { groupTodosByCategory } from "../src/utils/todoList.ts";
import {
    appendTodoCategories,
    moveTodoCategory,
    readTodoCategoryOrder,
    renameInTodoCategoryOrder,
    todoCategoryOrderKey,
} from "../src/utils/todoCategoryOrder.ts";
import { applyTodoCategoryRename, planTodoCategoryRename } from "../src/utils/todoCategoryRename.ts";

const items = [
    { id: "a", createdAt: "2026-12-01", text: "車票 [確認]", category: "Travel", checked: false, link: " https://example.com/a)b c " },
    { id: "b", createdAt: "2026-12-02", text: "購物", category: "Shopping", checked: true, link: "javascript:alert(1)" },
    { id: "c", createdAt: "2026-11-30", text: "未整理", checked: false },
];

test("links preserve trimmed spelling, require an absolute HTTP(S) URL, and count code points", () => {
    const prefix = "https://example.com/";
    assert.equal(validateTodoLink("  HTTPS://Example.COM/a  "), "HTTPS://Example.COM/a");
    assert.equal(validateTodoLink("  "), "");
    assert.equal(validateTodoLink(), "");
    for (const invalid of ["www.example.com/item", "//example.com", "https://", "javascript:alert(1)", "data:text/plain,hello"]) {
        assert.equal(validateTodoLink(invalid), null, invalid);
    }
    const limit = prefix + "🧳".repeat(2000 - prefix.length);
    assert.equal(validateTodoLink(limit), limit);
    assert.equal(validateTodoLink(limit + "🧳"), null);
});

test("copy carries valid links, drops invalid ones, and detects duplicates by text", () => {
    const candidates = buildCopyCandidates(items, [{ text: items[0].text }]);
    assert.equal(candidates.find((candidate) => candidate.id === "a")?.isDuplicate, true);
    assert.deepEqual(buildCopyItems(candidates, new Set(["a", "b", "c"])), [
        { text: items[2].text, checked: false },
        { text: items[0].text, category: "Travel", checked: false, link: "https://example.com/a)b c" },
        { text: items[1].text, category: "Shopping", checked: false },
    ]);
});

test("Markdown escapes link text and encodes destination punctuation and spaces", () => {
    const markdown = formatTodosAsMarkdown(items, { ownerDisplayName: "我" });
    assert.match(markdown, /- \[ \] \[車票 \\\[確認\\\]\]\(https:\/\/example\.com\/a%29b%20c\)/);
    assert.match(markdown, /- \[x\] 購物\n/);
    assert.match(markdown, /- \[ \] 未整理\n/);
});

test("Markdown percent-encodes ampersands so CommonMark does not rewrite character references", () => {
    const markdown = formatTodosAsMarkdown([
        { text: "商品", checked: false, category: "購物", createdAt: "2026-12-01", link: "https://example.com/?a=1&copy;=2" },
    ], { ownerDisplayName: "我" });
    assert.match(markdown, /\(https:\/\/example\.com\/\?a=1%26copy;=2\)/);
    assert.doesNotMatch(markdown, /\?a=1&copy;=2/);
});

test("rename plans distinguish invalid, no-op, new name and merge confirmation", () => {
    const names = ["Travel", "Shopping"];
    assert.equal(planTodoCategoryRename("Travel", "未分類", items, names).kind, "invalid");
    assert.equal(planTodoCategoryRename("", "新分類", items, names).kind, "invalid");
    assert.equal(planTodoCategoryRename("Travel", " travel ", items, names).kind, "unchanged");
    assert.deepEqual(planTodoCategoryRename("Travel", "待\n買", items, names), {
        kind: "rename", to: "待 買", targetCount: 0, confirmation: null,
    });
    assert.deepEqual(planTodoCategoryRename("Travel", " shopping ", items, names), {
        kind: "rename", to: "Shopping", targetCount: 1, confirmation: "將併入『Shopping』（已有 1 項）",
    });
});

test("merging a category waits for confirmation and cancellation writes nothing", async () => {
    const plan = planTodoCategoryRename("Travel", "shopping", items, ["Travel", "Shopping"]);
    assert.equal(plan.kind, "rename");
    const calls: string[] = [];
    const write = async () => {
        calls.push("write");
        return 1;
    };
    const confirm = (accepted: boolean) => (message: string) => {
        calls.push(message);
        return accepted;
    };
    const prompt = "將併入『Shopping』（已有 1 項）";
    assert.equal(await applyTodoCategoryRename(plan, confirm(false), write), null);
    assert.deepEqual(calls, [prompt]);
    assert.equal(await applyTodoCategoryRename(plan, confirm(true), write), 1);
    assert.deepEqual(calls, [prompt, prompt, "write"]);
});

test("category order is scoped, retains empty slots, and preserves target position on merge", () => {
    const key = todoCategoryOrderKey("sheet-1", "me@example.com");
    const storage = new Map([[key, '["Shopping","空分類","Travel","未分類"]']]);
    const getItem = (name: string) => storage.get(name) ?? null;
    const order = readTodoCategoryOrder({ getItem }, key);
    assert.equal(key, "tripsplit-todo-category-order::sheet-1::me@example.com");
    assert.deepEqual(order, ["Shopping", "空分類", "Travel"]);
    assert.deepEqual(readTodoCategoryOrder({ getItem }, todoCategoryOrderKey("sheet-2", "me@example.com")), []);
    assert.deepEqual(readTodoCategoryOrder({ getItem: () => { throw Error(); } }, key), []);
    assert.deepEqual(appendTodoCategories(order, ["Travel", "新分類", "未分類"]), [...order, "新分類"]);
    assert.deepEqual(renameInTodoCategoryOrder(order, "Shopping", "待買", false), ["待買", "空分類", "Travel"]);
    assert.deepEqual(renameInTodoCategoryOrder(order, "Shopping", "Travel", true), ["空分類", "Travel"]);
    assert.deepEqual(moveTodoCategory(order, "Travel", "Shopping", ["Shopping", "Travel"]), ["Travel", "空分類", "Shopping"]);
});

test("my Markdown and groups honor saved order, teammate views retain createdAt order", () => {
    const order = ["Shopping", "空分類", "Travel"];
    const withNewCategory = [...items, { ...items[0], id: "d", category: "New", createdAt: "2026-11-29" }];
    assert.deepEqual(groupTodosByCategory(withNewCategory, []).map(({ key }) => key), ["New", "Travel", "Shopping", ""]);
    assert.deepEqual(groupTodosByCategory(withNewCategory, order).map(({ key }) => key), ["Shopping", "Travel", "New", ""]);
    assert.deepEqual(groupTodosByCategory(items, order).map(({ label }) => label), ["Shopping", "Travel", "未分類"]);
    const headers = (markdown: string) => markdown.match(/^### .+$/gm);
    assert.deepEqual(headers(formatTodosAsMarkdown(items, { ownerDisplayName: "我", categoryOrder: order })), [
        "### Shopping", "### Travel", "### 未分類",
    ]);
    assert.deepEqual(headers(formatTodosAsMarkdown(items, { ownerDisplayName: "旅伴" })), [
        "### Travel", "### Shopping", "### 未分類",
    ]);
});

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { QueryClient } from "@tanstack/react-query";
import type {
    AddExpenseRequest,
    CanonicalExpenseRecord,
    Expense,
} from "../src/types.ts";
import {
    EXPENSE_CONFLICT_MESSAGE,
    getExpenseDialogTitle,
    getExpenseFormSubmitFeedback,
    mapExpenseRecordToFormDraft,
    removeExpenseFromList,
    upsertExpenseInList,
} from "../src/utils/expenseEdit.ts";
import { evaluateExpenseSplit } from "../src/utils/expenseSplits.ts";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@/")) {
            const base = path.join(REPO_ROOT, specifier.slice(2));
            for (const candidate of [
                base,
                `${base}.ts`,
                `${base}.tsx`,
                path.join(base, "index.ts"),
            ]) {
                if (existsSync(candidate)) {
                    return {
                        url: pathToFileURL(candidate).href,
                        shortCircuit: true,
                    };
                }
            }
        }
        if (
            (specifier.startsWith("./") || specifier.startsWith("../")) &&
            context.parentURL?.startsWith("file://") &&
            !path.extname(specifier)
        ) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const base = path.resolve(parentDir, specifier);
            for (const candidate of [
                `${base}.ts`,
                `${base}.tsx`,
                path.join(base, "index.ts"),
            ]) {
                if (existsSync(candidate)) {
                    return {
                        url: pathToFileURL(candidate).href,
                        shortCircuit: true,
                    };
                }
            }
        }
        return nextResolve(specifier, context);
    },
});

const { api } = await import("../services/api.ts");
const { EXPENSES_KEY } = await import("../services/cacheKeys.ts");
const { SHEET_ID_STORAGE_KEY } = await import("../src/utils/sheetSelection.ts");

const GCF_BASE = "https://gcf.example.test";
const AUTH_PROXY_BASE = "https://auth.example.test";
const SHEET_A = "sheet-a";
const SHEET_B = "sheet-b";
const USER_MEI = "mei@example.com";
const USER_MING = "ming@example.com";
const USER_HUA = "hua@example.com";


type FetchCall = {
    url: string;
    init?: RequestInit;
};

const originalFetch = globalThis.fetch;
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "window",
);
const originalEnv = {
    NEXT_PUBLIC_TRAVEL_SPLIT_GCF: process.env.NEXT_PUBLIC_TRAVEL_SPLIT_GCF,
    NEXT_PUBLIC_AUTH_PROXY: process.env.NEXT_PUBLIC_AUTH_PROXY,
    NEXT_PUBLIC_SHEET_ID: process.env.NEXT_PUBLIC_SHEET_ID,
};

let storageMap: Map<string, string>;
let mockLocation: { href: string };

function installBrowserStubs() {
    storageMap = new Map<string, string>();
    mockLocation = { href: "https://app.example.test/" };

    Object.defineProperty(globalThis, "window", {
        value: {
            localStorage: {
                getItem: (key: string) => storageMap.get(key) ?? null,
                setItem: (key: string, value: string) => {
                    storageMap.set(key, String(value));
                },
                removeItem: (key: string) => {
                    storageMap.delete(key);
                },
                clear: () => {
                    storageMap.clear();
                },
            },
            location: mockLocation,
            dispatchEvent: () => true,
        },
        configurable: true,
        writable: true,
    });
}

function restoreGlobals() {
    globalThis.fetch = originalFetch;

    if (originalWindowDescriptor) {
        Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
        delete (globalThis as { window?: unknown }).window;
    }

    for (const [key, value] of Object.entries(originalEnv)) {
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }
}

function mockFetch(
    handler: (
        url: string,
        init: RequestInit | undefined,
        calls: FetchCall[],
    ) => Response | Promise<Response>,
) {
    const calls: FetchCall[] = [];
    globalThis.fetch = (async (
        input: string | URL | Request,
        init?: RequestInit,
    ) => {
        const url =
            typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url;
        calls.push({ url, init });
        return handler(url, init, calls);
    }) as typeof fetch;
    return calls;
}

function jsonResponse(body: unknown, status = 200, statusText = "OK") {
    return new Response(JSON.stringify(body), {
        status,
        statusText,
        headers: { "Content-Type": "application/json" },
    });
}

function makeCanonicalRecord(
    overrides: Partial<CanonicalExpenseRecord> = {},
): CanonicalExpenseRecord {
    return {
        timestamp: "1732416000000-00000000-0000-4000-8000-000000000001",
        date: "2026-11-24",
        itemName: "午餐",
        category: "餐飲",
        payer: USER_MEI,
        payerName: "小美",
        amount: 3600,
        currency: "JPY",
        exchangeRate: 0.215,
        settled: false,
        calculation: {
            amount: "3600",
            exchangeRate: "0.215",
            method: { kind: "equally", participants: [USER_MEI, USER_MING] },
        },
        note: "",
        updatedAt: "2026-11-30T01:23:45.000Z",
        ...overrides,
    };
}

function makeEditPayload(
    overrides: Partial<AddExpenseRequest> = {},
): AddExpenseRequest {
    return {
        date: "2026-11-24",
        itemName: "午餐（修改）",
        category: "餐飲",
        payer: USER_MEI,
        amount: 4000,
        currency: "JPY",
        exchangeRate: 0.215,
        calculation: {
            amount: "4000",
            exchangeRate: "0.215",
            method: { kind: "equally", participants: [USER_MEI, USER_MING] },
        },
        ...overrides,
    };
}

function makeExpense(overrides: Partial<Expense> = {}): Expense {
    return makeCanonicalRecord(overrides);
}

beforeEach(() => {
    process.env.NEXT_PUBLIC_TRAVEL_SPLIT_GCF = GCF_BASE;
    process.env.NEXT_PUBLIC_AUTH_PROXY = AUTH_PROXY_BASE;
    process.env.NEXT_PUBLIC_SHEET_ID = JSON.stringify([SHEET_A, SHEET_B]);
    installBrowserStubs();
    window.localStorage.setItem(SHEET_ID_STORAGE_KEY, SHEET_A);
});

afterEach(() => {
    restoreGlobals();
});

// ---------------------------------------------------------------------------
// 1. mapExpenseRecordToFormDraft
// ---------------------------------------------------------------------------

test("mapExpenseRecordToFormDraft restores single split (payer pays for self -> singleRecipient null)", () => {
    const record = makeCanonicalRecord({
        amount: 150,
        currency: "TWD",
        exchangeRate: 1,
        settled: true,
        calculation: {
            amount: "150",
            exchangeRate: "1",
            method: { kind: "single", email: USER_MEI },
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.deepEqual(draft, {
        date: "2026-11-24",
        itemName: "午餐",
        category: "餐飲",
        amount: "150",
        currency: "TWD",
        exchangeRate: "1",
        payer: USER_MEI,
        splitMode: "single",
        singleRecipient: null,
        selectedUsers: [],
        specificSplits: {},
        note: "",
    });

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "single", email: draft.singleRecipient ?? draft.payer },
    });
    assert.deepEqual(evaluated, {
        kind: "valid",
        summary: null,
        splits: { [USER_MEI]: 150 },
    });
});

test("mapExpenseRecordToFormDraft restores single split for another beneficiary and trusts payer email", () => {
    const record = makeCanonicalRecord({
        payer: USER_MEI,
        payerName: "不同的顯示名稱",
        calculation: {
            amount: "10.50",
            exchangeRate: "32.5",
            method: { kind: "single", email: USER_MING },
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.equal(draft.payer, USER_MEI);
    assert.equal(draft.splitMode, "single");
    assert.equal(draft.singleRecipient, USER_MING);
    assert.equal(draft.amount, "10.50");
    assert.equal(draft.exchangeRate, "32.5");
    assert.deepEqual(draft.selectedUsers, []);
    assert.deepEqual(draft.specificSplits, {});

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "single", email: draft.singleRecipient ?? draft.payer },
    });
    assert.equal(evaluated.kind, "valid");
});

test("mapExpenseRecordToFormDraft restores equally split and clones participants", () => {
    const participants = [USER_MEI, USER_MING, USER_HUA];
    const record = makeCanonicalRecord({
        calculation: {
            amount: "3600",
            exchangeRate: "0.215",
            method: { kind: "equally", participants },
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.equal(draft.splitMode, "equally");
    assert.equal(draft.singleRecipient, null);
    assert.deepEqual(draft.selectedUsers, [USER_MEI, USER_MING, USER_HUA]);
    assert.notEqual(draft.selectedUsers, participants);
    assert.deepEqual(draft.specificSplits, {});

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "equally", participants: draft.selectedUsers },
    });
    assert.equal(evaluated.kind, "valid");
});

test("mapExpenseRecordToFormDraft restores specific split and clones amounts", () => {
    const amounts = { [USER_MEI]: "1200.5", [USER_MING]: "2399.5" };
    const record = makeCanonicalRecord({
        calculation: {
            amount: "3600",
            exchangeRate: "0.215",
            method: { kind: "specific", amounts },
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.equal(draft.splitMode, "specific");
    assert.equal(draft.singleRecipient, null);
    assert.deepEqual(draft.selectedUsers, []);
    assert.deepEqual(draft.specificSplits, {
        [USER_MEI]: "1200.5",
        [USER_MING]: "2399.5",
    });
    assert.notEqual(draft.specificSplits, amounts);

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "specific", amounts: draft.specificSplits },
    });
    assert.equal(evaluated.kind, "valid");
});

test("mapExpenseRecordToFormDraft normalizes slash and ISO dates to YYYY-MM-DD", () => {
    assert.equal(
        mapExpenseRecordToFormDraft(makeCanonicalRecord({ date: "2026/11/24" }))
            .date,
        "2026-11-24",
    );
    assert.equal(
        mapExpenseRecordToFormDraft(makeCanonicalRecord({ date: "2026/5/9" }))
            .date,
        "2026-05-09",
    );
    assert.equal(
        mapExpenseRecordToFormDraft(
            makeCanonicalRecord({ date: "2026-11-24T00:00:00.000Z" }),
        ).date,
        "2026-11-24",
    );
});

test("mapExpenseRecordToFormDraft carries the note and keeps calculation as the only split source", () => {
    const draft = mapExpenseRecordToFormDraft(
        makeCanonicalRecord({ note: "多付了服務費", settled: true }),
    );
    assert.equal(draft.note, "多付了服務費");
    assert.equal(draft.splitMode, "equally");
    assert.deepEqual(draft.selectedUsers, [USER_MEI, USER_MING]);
    assert.equal(mapExpenseRecordToFormDraft(makeCanonicalRecord({ note: "" })).note, "");
});

// ---------------------------------------------------------------------------
// 2. Cache helpers (optimistic insert / replace / remove) and settlement refresh
// ---------------------------------------------------------------------------

test("upsertExpenseInList inserts new records and replaces by timestamp without mutating", () => {
    const first = makeExpense({ timestamp: "ts-1", itemName: "午餐" });
    const second = makeExpense({ timestamp: "ts-2", itemName: "車票" });
    const list = [first, second];

    const replaced = upsertExpenseInList(list, { ...first, itemName: "午餐（修改）", updatedAt: "2026-11-30T02:00:00.000Z" });
    assert.notEqual(replaced, list);
    assert.deepEqual(replaced.map((e) => e.itemName), ["午餐（修改）", "車票"]);
    assert.equal(replaced[0].updatedAt, "2026-11-30T02:00:00.000Z");
    assert.deepEqual(list, [first, second]);

    const third = makeExpense({ timestamp: "ts-3", itemName: "門票" });
    assert.deepEqual(upsertExpenseInList(list, third).map((e) => e.timestamp), ["ts-1", "ts-2", "ts-3"]);
    assert.deepEqual(upsertExpenseInList(undefined, third), [third]);
});

test("removeExpenseFromList drops only the matching timestamp", () => {
    const first = makeExpense({ timestamp: "ts-1" });
    const second = makeExpense({ timestamp: "ts-2" });
    assert.deepEqual(removeExpenseFromList([first, second], "ts-1"), [second]);
    assert.equal(removeExpenseFromList(undefined, "ts-1"), undefined);
});

test("applyExpenseOutcomeToCache refreshes the trip settlement after confirmed writes and conflicts only", async () => {
    const { applyExpenseOutcomeToCache, getSettlementQueryKey } = await import("../services/expenseCache.ts");
    const record = makeExpense({ timestamp: "ts-lunch" });
    const outcomes = [
        { outcome: { result: "saved" as const, record }, refreshes: true },
        { outcome: { result: "deleted" as const, timestamp: "ts-lunch" }, refreshes: true },
        { outcome: { result: "conflict" as const, current: record }, refreshes: true },
        { outcome: { result: "rejected" as const }, refreshes: false },
        { outcome: { result: "unknown" as const }, refreshes: false },
    ];
    for (const { outcome, refreshes } of outcomes) {
        const queryClient = new QueryClient();
        const settlementA = getSettlementQueryKey(SHEET_A);
        const settlementB = getSettlementQueryKey(SHEET_B);
        queryClient.setQueryData(settlementA, { members: [], transfers: [] });
        queryClient.setQueryData(settlementB, { members: [], transfers: [] });
        queryClient.setQueryData<Expense[]>([EXPENSES_KEY, SHEET_A], [record]);

        applyExpenseOutcomeToCache(queryClient, SHEET_A, outcome);

        assert.equal(queryClient.getQueryState(settlementA)?.isInvalidated, refreshes, outcome.result);
        assert.equal(queryClient.getQueryState(settlementB)?.isInvalidated, false, outcome.result);
        queryClient.clear();
    }
});

test("expenses cache key is per sheet (no email), versioned, with a 5 minute staleTime", async () => {
    const cacheKeys = await import("../services/cacheKeys.ts");
    assert.equal(cacheKeys.EXPENSES_KEY, "tripsplit_expenses_v2");
    assert.notEqual(cacheKeys.EXPENSES_KEY, cacheKeys.LEGACY_EXPENSES_KEY);
    assert.equal(cacheKeys.EXPENSES_STALE_TIME_MS, 5 * 60 * 1000);

    const cacheSource = readFileSync(path.join(REPO_ROOT, "services/expenseCache.ts"), "utf8");
    assert.match(cacheSource, /\[EXPENSES_KEY, sheetId\] as const/);
    assert.match(cacheSource, /\[SETTLEMENT_KEY, sheetId\] as const/);
    assert.equal(cacheKeys.SETTLEMENT_KEY, "tripsplit_settlement");
    const source = readFileSync(path.join(REPO_ROOT, "services/dataFetcher.ts"), "utf8");
    assert.match(source, /staleTime: EXPENSES_STALE_TIME_MS/);
    assert.equal((source.match(/staleTime: EXPENSES_STALE_TIME_MS/g) || []).length, 2);
    assert.equal(/refetchOnWindowFocus:\s*true/.test(source), false);
    const queryClientSource = readFileSync(path.join(REPO_ROOT, "services/queryClient.ts"), "utf8");
    assert.match(queryClientSource, /refetchOnWindowFocus: false/);
    assert.match(queryClientSource, /removeQueries\(\{ queryKey: \[EXPENSES_KEY\] \}\)/);
    assert.match(queryClientSource, /removeQueries\(\{ queryKey: \[LEGACY_EXPENSES_KEY\] \}\)/);
    assert.match(queryClientSource, /removeQueries\(\{ queryKey: \[SETTLEMENT_KEY\] \}\)/);
});

test("cache updates touch only [EXPENSES_KEY, sheetId]", () => {
    const queryClient = new QueryClient();
    const keyA = [EXPENSES_KEY, SHEET_A];
    const keyB = [EXPENSES_KEY, SHEET_B];
    const row = makeExpense({ timestamp: "ts-shared" });
    queryClient.setQueryData<Expense[]>(keyA, [row]);
    queryClient.setQueryData<Expense[]>(keyB, [row]);

    queryClient.setQueryData<Expense[]>(keyA, (old) => removeExpenseFromList(old, "ts-shared"));

    assert.deepEqual(queryClient.getQueryData(keyA), []);
    assert.deepEqual(queryClient.getQueryData(keyB), [row]);
});

// ---------------------------------------------------------------------------
// 3. src/types.ts cleanup check
// ---------------------------------------------------------------------------

test("src/types.ts no longer defines legacy inverted EditExpenseRequest or isAddExpenseRequest", () => {
    const typesSource = readFileSync(
        path.join(REPO_ROOT, "src/types.ts"),
        "utf8",
    );
    assert.equal(typesSource.includes("EditExpenseRequest"), false);
    assert.equal(typesSource.includes("isAddExpenseRequest"), false);
});

// ---------------------------------------------------------------------------
// 4. services/api.ts: getExpense & editExpense
// ---------------------------------------------------------------------------

test("api.getExpenses fetches GET /expenses?sheetId without email and returns canonical records", async () => {
    const records = [makeCanonicalRecord(), makeCanonicalRecord({ timestamp: "ts-2", note: "備註" })];
    const calls = mockFetch(() => jsonResponse({ success: true, data: records }, 200));
    const controller = new AbortController();

    assert.deepEqual(await api.getExpenses(SHEET_A, controller.signal), records);
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/expenses");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(url.searchParams.has("email"), false);
    assert.equal(calls[0].init?.method, "GET");
});

test("api.getExpenses rejects responses that are not canonical records", async () => {
    for (const data of [null, {}, [{ timestamp: "x" }], [{ ...makeCanonicalRecord(), calculation: null }]]) {
        mockFetch(() => jsonResponse({ success: true, data }, 200));
        await assert.rejects(api.getExpenses(SHEET_A));
    }
});

test("api.getSettlement fetches GET /settlement?sheetId without email and validates the shape", async () => {
    const settlement = {
        members: [{ email: USER_MEI, name: "小美", paid: 100, owed: 50, net: 50 }],
        transfers: [{ from: USER_MING, to: USER_MEI, amount: 50 }],
    };
    const calls = mockFetch(() => jsonResponse({ success: true, data: settlement }, 200));
    assert.deepEqual(await api.getSettlement(SHEET_A), settlement);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/settlement");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(url.searchParams.has("email"), false);
    assert.equal(calls[0].init?.method, "GET");

    for (const data of [null, [], { members: [] }, { members: [{ email: USER_MEI }], transfers: [] }]) {
        mockFetch(() => jsonResponse({ success: true, data }, 200));
        await assert.rejects(api.getSettlement(SHEET_A));
    }
    mockFetch(() => jsonResponse({ success: false, error: { code: "FORBIDDEN", message: "no" } }, 403));
    await assert.rejects(api.getSettlement(SHEET_A));
});

test("api.deleteExpense sends timestamp + updatedAt and maps 409 to conflict", async () => {
    const current = makeCanonicalRecord({ updatedAt: "2026-11-30T03:00:00.000Z" });
    const calls = mockFetch(() =>
        jsonResponse({ success: true, data: { deletedTimestamp: current.timestamp, deletedCount: 1 } }, 200),
    );
    assert.deepEqual(
        await api.deleteExpense(SHEET_A, current.timestamp, "2026-11-30T01:00:00.000Z"),
        { result: "deleted", timestamp: current.timestamp },
    );
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/delete");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(calls[0].init?.method, "DELETE");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
        timestamp: current.timestamp,
        updatedAt: "2026-11-30T01:00:00.000Z",
    });

    mockFetch(() =>
        jsonResponse({ success: false, data: { current }, error: { code: "CONFLICT", message: "stale" } }, 409, "Conflict"),
    );
    assert.deepEqual(
        await api.deleteExpense(SHEET_A, current.timestamp, "stale"),
        { result: "conflict", current },
    );

    mockFetch(() => jsonResponse({ success: true, data: { deletedTimestamp: "other", deletedCount: 1 } }, 200));
    await assert.rejects(api.deleteExpense(SHEET_A, current.timestamp, "x"));
});

test("api.editExpense sends PATCH /edit with { timestamp, updatedAt, payload } and returns the saved record", async () => {
    const ts = "1732416000000-00000000-0000-4000-8000-000000000001";
    const payload = { ...makeEditPayload(), note: "新的備註" };
    const saved = makeCanonicalRecord({ itemName: payload.itemName, note: "新的備註", updatedAt: "2026-11-30T02:00:00.000Z" });

    const calls = mockFetch(() => jsonResponse({ success: true, data: saved }, 200));

    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "2026-11-30T01:23:45.000Z", payload, () => true),
        { result: "saved", record: saved },
    );
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/edit");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(calls[0].init?.method, "PATCH");
    assert.equal(calls[0].init?.credentials, "include");
    assert.equal(calls[0].init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
        timestamp: ts,
        updatedAt: "2026-11-30T01:23:45.000Z",
        payload,
    });

    // A success without a canonical record cannot be applied to the cache.
    for (const data of [{ timestamp: ts }, null, { isOperatorInvolved: true }]) {
        mockFetch(() => jsonResponse({ success: true, data }, 200));
        assert.deepEqual(
            await api.editExpense(SHEET_A, ts, "u", payload, () => true),
            { result: "unknown" },
        );
    }
});

test("api.editExpense maps HTTP 409 CONFLICT to conflict with the server's current record", async () => {
    const current = makeCanonicalRecord({ itemName: "別人改的", updatedAt: "2026-11-30T05:00:00.000Z" });
    mockFetch(() =>
        jsonResponse(
            { success: false, data: { current }, error: { code: "CONFLICT", message: "stale" } },
            409,
            "Conflict",
        ),
    );
    assert.deepEqual(
        await api.editExpense(SHEET_A, current.timestamp, "stale", makeEditPayload(), () => true),
        { result: "conflict", current },
    );

    mockFetch(() => jsonResponse({ success: false, data: null }, 409, "Conflict"));
    assert.deepEqual(
        await api.editExpense(SHEET_A, current.timestamp, "stale", makeEditPayload(), () => true),
        { result: "conflict", current: null },
    );
});

test("api.addExpense posts the payload with note and returns the created record", async () => {
    const created = makeCanonicalRecord({ timestamp: "ts-new", note: "備註" });
    const calls = mockFetch(() => jsonResponse({ success: true, data: created }, 200));
    const payload = { ...makeEditPayload(), note: "備註" };
    assert.deepEqual(await api.addExpense(payload, SHEET_A, () => true), {
        result: "saved",
        record: created,
    });
    assert.equal(new URL(calls[0].url).pathname, "/add");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { payload });
});

test("api.editExpense classifies rejected and unknown responses identically to readExpenseWriteResult", async () => {
    const ts = "ts-1";
    const payload = makeEditPayload();

    // Missing timestamp or sheetId rejects without calling fetch.
    const noFetchCalls = mockFetch(() => jsonResponse({ success: true }, 200));
    assert.deepEqual(
        await api.editExpense(SHEET_A, "  ", "u", payload, () => true),
        { result: "rejected" },
    );
    assert.deepEqual(
        await api.editExpense("  ", ts, "u", payload, () => true),
        { result: "rejected" },
    );
    assert.equal(noFetchCalls.length, 0);

    // 400 / 422 / 200 with success:false -> rejected
    for (const status of [200, 400, 422]) {
        mockFetch(() =>
            jsonResponse(
                {
                    success: false,
                    data: null,
                    error: { code: "INVALID_PARAMS", message: "Bad request" },
                },
                status,
            ),
        );
        assert.deepEqual(
            await api.editExpense(SHEET_A, ts, "u", payload, () => true),
            { result: "rejected" },
        );
    }

    // 404 / 500 / malformed JSON / missing success / network error -> unknown
    for (const status of [404, 500, 503]) {
        mockFetch(() =>
            jsonResponse(
                { success: false, error: { message: "Server issue" } },
                status,
            ),
        );
        assert.deepEqual(
            await api.editExpense(SHEET_A, ts, "u", payload, () => true),
            { result: "unknown" },
        );
    }

    mockFetch(() => new Response("not json", { status: 200 }));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => true),
        { result: "unknown" },
    );

    mockFetch(() => jsonResponse({ ok: true }, 200));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => true),
        { result: "unknown" },
    );

    mockFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => true),
        { result: "unknown" },
    );
});

test("api.editExpense respects canReplayWrite on 401/403 refresh", async () => {
    const ts = "ts-1";
    const payload = makeEditPayload();

    // canReplayWrite === true + refresh succeeds -> replays PATCH once and succeeds.
    let editAttempts = 0;
    mockFetch((url) => {
        if (url.startsWith(`${AUTH_PROXY_BASE}/auth/travel-split/refresh`)) {
            return jsonResponse({ ok: true }, 200);
        }
        editAttempts += 1;
        if (editAttempts === 1) {
            return jsonResponse({ success: false }, 401, "Unauthorized");
        }
        return jsonResponse(
            { success: true, data: makeCanonicalRecord({ timestamp: ts }) },
            200,
        );
    });
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => true),
        { result: "saved", record: makeCanonicalRecord({ timestamp: ts }) },
    );
    assert.equal(editAttempts, 2);

    // canReplayWrite === false -> does NOT replay PATCH, returns rejected.
    editAttempts = 0;
    mockFetch((url) => {
        if (url.startsWith(`${AUTH_PROXY_BASE}/auth/travel-split/refresh`)) {
            return jsonResponse({ ok: true }, 200);
        }
        editAttempts += 1;
        return jsonResponse({ success: false }, 401, "Unauthorized");
    });
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => false),
        { result: "rejected" },
    );
    assert.equal(editAttempts, 1);

    // Refresh fails -> does NOT redirect, returns rejected.
    const initialHref = mockLocation.href;
    mockFetch((url) => {
        if (url.startsWith(`${AUTH_PROXY_BASE}/auth/travel-split/refresh`)) {
            return jsonResponse({ ok: false }, 401, "Unauthorized");
        }
        return jsonResponse({ success: false }, 403, "Forbidden");
    });
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, "u", payload, () => true),
        { result: "rejected" },
    );
    assert.equal(mockLocation.href, initialHref);
});

test("api.editExpense returns unknown and aborts after 20s timeout", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    let aborted = false;
    mockFetch((_url, init) => {
        return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
                aborted = true;
                reject(new DOMException("Aborted", "AbortError"));
            });
        });
    });

    const promise = api.editExpense(
        SHEET_A,
        "ts-timeout",
        "u",
        makeEditPayload(),
        () => true,
    );
    t.mock.timers.tick(20_000);
    const outcome = await promise;

    assert.deepEqual(outcome, { result: "unknown" });
    assert.equal(aborted, true);
});

// ---------------------------------------------------------------------------
// 5. Phase 2 UI helpers: dialog titles & submit feedback copy
// ---------------------------------------------------------------------------

test("getExpenseDialogTitle returns Traditional Chinese option B titles", () => {
    assert.equal(getExpenseDialogTitle("add"), "新增支出");
    assert.equal(getExpenseDialogTitle("detail"), "支出詳情");
    assert.equal(getExpenseDialogTitle("edit"), "編輯支出");
});

test("getExpenseFormSubmitFeedback shows the exact 409 conflict copy", () => {
    assert.equal(EXPENSE_CONFLICT_MESSAGE, "資料已被其他人更新，已重新載入，請再確認後儲存。");
    assert.deepEqual(getExpenseFormSubmitFeedback("edit", "conflict"), {
        kind: "warning",
        message: "資料已被其他人更新，已重新載入，請再確認後儲存。",
    });
});

test("getExpenseFormSubmitFeedback distinguishes add vs edit rejected/unknown copy", () => {
    assert.equal(getExpenseFormSubmitFeedback("add", "idle"), null);
    assert.equal(getExpenseFormSubmitFeedback("add", "saving"), null);
    assert.equal(getExpenseFormSubmitFeedback("add", "saved"), null);
    assert.equal(getExpenseFormSubmitFeedback("edit", "idle"), null);
    assert.equal(getExpenseFormSubmitFeedback("edit", "saving"), null);
    assert.equal(getExpenseFormSubmitFeedback("edit", "saved"), null);

    assert.deepEqual(getExpenseFormSubmitFeedback("add", "rejected"), {
        kind: "error",
        message: "無法新增支出，請重試。",
    });
    assert.deepEqual(getExpenseFormSubmitFeedback("add", "unknown"), {
        kind: "warning",
        message:
            "暫時無法確認是否已儲存。請先查看這個旅程的紀錄，再決定是否重新新增。",
    });

    assert.deepEqual(getExpenseFormSubmitFeedback("edit", "rejected"), {
        kind: "error",
        message: "無法更新支出，請重試。",
    });
    const editUnknown = getExpenseFormSubmitFeedback("edit", "unknown");
    assert.deepEqual(editUnknown, {
        kind: "warning",
        message:
            "暫時無法確認是否已儲存。請先查看這個旅程的紀錄，再決定是否再次儲存。",
    });
    assert.equal(editUnknown?.message.includes("重新新增"), false);
});

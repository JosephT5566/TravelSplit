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
    applyEditSuccessToExpenses,
    getExpenseDialogTitle,
    getExpenseFormSubmitFeedback,
    mapExpenseRecordToFormDraft,
} from "../src/utils/expenseEdit.ts";
import { evaluateExpenseSplit } from "../src/utils/expenseSplits.ts";
import { calculateSettlements } from "../src/utils/settlements.ts";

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

const USERS: Record<string, string> = {
    [USER_MEI]: "小美",
    [USER_MING]: "小明",
    [USER_HUA]: "小華",
};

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
        splitsJson: { [USER_MEI]: 430, [USER_MING]: 430 },
        calculation: {
            amount: "4000",
            exchangeRate: "0.215",
            method: { kind: "equally", participants: [USER_MEI, USER_MING] },
        },
        ...overrides,
    };
}

function makeExpense(overrides: Partial<Expense> = {}): Expense {
    return {
        timestamp: "1732416000000-00000000-0000-4000-8000-000000000001",
        date: "2026-11-24",
        itemName: "午餐",
        category: "餐飲",
        payer: "小美",
        amount: 3600,
        currency: "JPY",
        exchangeRate: 0.215,
        splitsJson: { [USER_MEI]: 387, [USER_MING]: 387 },
        ...overrides,
    };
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

test("mapExpenseRecordToFormDraft converts legacy calculation=null TWD shares back to expense currency", () => {
    const record = makeCanonicalRecord({
        amount: 3600,
        currency: "JPY",
        exchangeRate: 0.215,
        calculation: null,
        shares: {
            [USER_MEI]: 387,
            [USER_MING]: 387,
            [USER_HUA]: 0,
            "negative@example.com": -10,
            "nan@example.com": Number.NaN,
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.equal(draft.splitMode, "specific");
    assert.equal(draft.amount, "3600");
    assert.equal(draft.exchangeRate, "0.215");
    assert.deepEqual(draft.specificSplits, {
        [USER_MEI]: "1800",
        [USER_MING]: "1800",
    });

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "specific", amounts: draft.specificSplits },
    });
    assert.deepEqual(evaluated, {
        kind: "valid",
        summary: "3600.00",
        splits: { [USER_MEI]: 387, [USER_MING]: 387 },
    });
});

test("mapExpenseRecordToFormDraft avoids binary float artifacts on exact decimal share/rate division", () => {
    const record = makeCanonicalRecord({
        amount: 3,
        currency: "USD",
        exchangeRate: 0.1,
        calculation: null,
        shares: {
            [USER_MEI]: 0.3,
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);
    assert.deepEqual(draft.specificSplits, { [USER_MEI]: "3" });

    const exactFractionRecord = makeCanonicalRecord({
        amount: 1,
        currency: "USD",
        exchangeRate: 32,
        calculation: null,
        shares: {
            [USER_MEI]: 4,
            [USER_MING]: 28,
        },
    });
    const exactFractionDraft = mapExpenseRecordToFormDraft(exactFractionRecord);
    assert.deepEqual(exactFractionDraft.specificSplits, {
        [USER_MEI]: "0.125",
        [USER_MING]: "0.875",
    });
    assert.equal(
        evaluateExpenseSplit({
            amount: exactFractionDraft.amount,
            exchangeRate: exactFractionDraft.exchangeRate,
            method: {
                kind: "specific",
                amounts: exactFractionDraft.specificSplits,
            },
        }).kind,
        "valid",
    );
});

test("mapExpenseRecordToFormDraft handles legacy calculation=null when shares do not sum to amount without throwing", () => {
    // 100 / 30 repeats (3.333...); 3.33 * 3 = 9.99 != 10.
    const record = makeCanonicalRecord({
        amount: 10,
        currency: "USD",
        exchangeRate: 30,
        calculation: null,
        shares: {
            [USER_MEI]: 100,
            [USER_MING]: 100,
            [USER_HUA]: 100,
        },
    });

    const draft = mapExpenseRecordToFormDraft(record);

    assert.equal(draft.splitMode, "specific");
    assert.deepEqual(draft.specificSplits, {
        [USER_MEI]: "3.33",
        [USER_MING]: "3.33",
        [USER_HUA]: "3.33",
    });

    const evaluated = evaluateExpenseSplit({
        amount: draft.amount,
        exchangeRate: draft.exchangeRate,
        method: { kind: "specific", amounts: draft.specificSplits },
    });
    assert.deepEqual(evaluated, {
        kind: "mismatch",
        summary: "9.99",
        direction: "under",
        difference: "0.01",
    });
});

test("mapExpenseRecordToFormDraft falls back to raw TWD shares when calculation=null and rate is missing or non-positive", () => {
    for (const rate of [null, 0, -0.2]) {
        const record = makeCanonicalRecord({
            amount: 500,
            currency: "JPY",
            exchangeRate: rate,
            calculation: null,
            shares: {
                [USER_MEI]: 107.5,
                [USER_MING]: 200,
                [USER_HUA]: 0,
            },
        });

        const draft = mapExpenseRecordToFormDraft(record);

        assert.equal(draft.splitMode, "specific");
        assert.equal(draft.exchangeRate, rate === null ? "" : String(rate));
        assert.deepEqual(draft.specificSplits, {
            [USER_MEI]: "107.5",
            [USER_MING]: "200",
        });
        assert.equal(
            evaluateExpenseSplit({
                amount: draft.amount,
                exchangeRate: draft.exchangeRate,
                method: { kind: "specific", amounts: draft.specificSplits },
            }).kind,
            "invalid-splits",
        );
    }

    // Missing amount and missing shares never throw.
    const sparseRecord = makeCanonicalRecord({
        amount: null,
        exchangeRate: null,
        calculation: null,
        shares: undefined,
    });
    const sparseDraft = mapExpenseRecordToFormDraft(sparseRecord);
    assert.equal(sparseDraft.splitMode, "specific");
    assert.equal(sparseDraft.amount, "");
    assert.equal(sparseDraft.exchangeRate, "");
    assert.deepEqual(sparseDraft.specificSplits, {});
});

// ---------------------------------------------------------------------------
// 2. applyEditSuccessToExpenses & calculateSettlements
// ---------------------------------------------------------------------------

test("applyEditSuccessToExpenses removes edited row only when isOperatorInvolved is false", () => {
    const first = makeExpense({ timestamp: "ts-1", itemName: "午餐" });
    const second = makeExpense({ timestamp: "ts-2", itemName: "車票" });
    const expenses = [first, second];

    // Still involved -> exact same array reference (invalidate refreshes from /data).
    const sameWhenInvolved = applyEditSuccessToExpenses(expenses, {
        timestamp: "ts-1",
        isOperatorInvolved: true,
    });
    assert.equal(sameWhenInvolved, expenses);

    // Omitted flag -> defaults to keeping the list unchanged.
    const sameWhenOmitted = applyEditSuccessToExpenses(expenses, {
        timestamp: "ts-1",
    });
    assert.equal(sameWhenOmitted, expenses);

    // Operator removed from split -> new array without ts-1; original untouched.
    const filtered = applyEditSuccessToExpenses(expenses, {
        timestamp: "ts-1",
        isOperatorInvolved: false,
    });
    assert.notEqual(filtered, expenses);
    assert.deepEqual(filtered, [second]);
    assert.deepEqual(expenses, [first, second]);

    // Undefined cache stays undefined.
    assert.equal(
        applyEditSuccessToExpenses(undefined, {
            timestamp: "ts-1",
            isOperatorInvolved: false,
        }),
        undefined,
    );
});

test("calculateSettlements reflects updated splitsJson/payer and removed rows after edit", () => {
    const tsLunch = "ts-lunch";
    const tsTicket = "ts-ticket";
    const beforeEdit: Expense[] = [
        makeExpense({
            timestamp: tsLunch,
            payer: "小美",
            splitsJson: { [USER_MEI]: 387, [USER_MING]: 387 },
        }),
        makeExpense({
            timestamp: tsTicket,
            payer: "小明",
            splitsJson: { [USER_MEI]: 100, [USER_MING]: 100 },
        }),
    ];

    // Before edit: 小美 paid 387 for 小明, 小明 paid 100 for 小美 -> net +287.
    assert.deepEqual(
        calculateSettlements({
            expenses: beforeEdit,
            currentUserEmail: USER_MEI,
            users: USERS,
        }),
        [{ email: USER_MING, balance: 287 }],
    );

    // After edit: lunch changed to 小華 paying, split equally among all 3 (258 each).
    const afterEdit: Expense[] = [
        {
            ...beforeEdit[0],
            payer: "小華",
            splitsJson: { [USER_MEI]: 258, [USER_MING]: 258, [USER_HUA]: 258 },
        },
        beforeEdit[1],
    ];
    assert.deepEqual(
        calculateSettlements({
            expenses: afterEdit,
            currentUserEmail: USER_MEI,
            users: USERS,
        }),
        [
            { email: USER_MING, balance: -100 },
            { email: USER_HUA, balance: -258 },
        ],
    );

    // After operator 小美 is removed from tsLunch completely.
    const afterRemoved = applyEditSuccessToExpenses(beforeEdit, {
        timestamp: tsLunch,
        isOperatorInvolved: false,
    });
    assert.deepEqual(
        calculateSettlements({
            expenses: afterRemoved,
            currentUserEmail: USER_MEI,
            users: USERS,
        }),
        [{ email: USER_MING, balance: -100 }],
    );
});

test("cache update scopes strictly to [EXPENSES_KEY, sheetId, userEmail]", () => {
    const queryClient = new QueryClient();
    const targetKey = [EXPENSES_KEY, SHEET_A, USER_MEI];
    const otherSheetKey = [EXPENSES_KEY, SHEET_B, USER_MEI];
    const otherUserKey = [EXPENSES_KEY, SHEET_A, USER_MING];

    const sharedTs = "ts-shared";
    const row = makeExpense({ timestamp: sharedTs });
    queryClient.setQueryData<Expense[]>(targetKey, [row]);
    queryClient.setQueryData<Expense[]>(otherSheetKey, [row]);
    queryClient.setQueryData<Expense[]>(otherUserKey, [row]);

    queryClient.setQueryData<Expense[]>(targetKey, (old) =>
        applyEditSuccessToExpenses(old, {
            timestamp: sharedTs,
            isOperatorInvolved: false,
        }),
    );

    assert.deepEqual(queryClient.getQueryData(targetKey), []);
    assert.deepEqual(queryClient.getQueryData(otherSheetKey), [row]);
    assert.deepEqual(queryClient.getQueryData(otherUserKey), [row]);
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

test("api.getExpense fetches GET /expense?sheetId&timestamp and returns canonical record", async () => {
    const canonical = makeCanonicalRecord();
    const calls = mockFetch(() =>
        jsonResponse({ success: true, data: canonical }, 200),
    );
    const controller = new AbortController();

    const record = await api.getExpense(
        SHEET_A,
        canonical.timestamp,
        controller.signal,
    );

    assert.deepEqual(record, canonical);
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/expense");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(url.searchParams.get("timestamp"), canonical.timestamp);
    assert.equal(calls[0].init?.method, "GET");
    assert.equal(calls[0].init?.credentials, "include");
    assert.equal(calls[0].init?.signal, controller.signal);
});

test("api.getExpense validates missing timestamp and invalid data payloads", async () => {
    const calls = mockFetch(() =>
        jsonResponse({ success: true, data: makeCanonicalRecord() }, 200),
    );

    await assert.rejects(
        api.getExpense(SHEET_A, "   "),
        /Missing expense timestamp/,
    );
    assert.equal(calls.length, 0);

    for (const invalidData of [null, [], "text", 42]) {
        mockFetch(() =>
            jsonResponse({ success: true, data: invalidData }, 200),
        );
        await assert.rejects(
            api.getExpense(SHEET_A, "ts-1"),
            /expected an object/,
        );
    }

    mockFetch(() =>
        jsonResponse(
            { success: true, data: { ...makeCanonicalRecord(), timestamp: "" } },
            200,
        ),
    );
    await assert.rejects(
        api.getExpense(SHEET_A, "ts-1"),
        /missing timestamp/,
    );

    mockFetch(() =>
        jsonResponse(
            {
                success: false,
                data: null,
                error: { code: "NOT_FOUND", message: "Expense not found" },
            },
            404,
            "Not Found",
        ),
    );
    await assert.rejects(api.getExpense(SHEET_A, "ts-missing"), /Failed to fetch/);
});

test("api.getExpense retries once after 401 token refresh", async () => {
    const canonical = makeCanonicalRecord();
    let expenseAttempts = 0;
    const calls = mockFetch((url) => {
        if (url.startsWith(`${AUTH_PROXY_BASE}/auth/travel-split/refresh`)) {
            return jsonResponse({ ok: true }, 200);
        }
        expenseAttempts += 1;
        if (expenseAttempts === 1) {
            return jsonResponse({ success: false }, 401, "Unauthorized");
        }
        return jsonResponse({ success: true, data: canonical }, 200);
    });

    const record = await api.getExpense(SHEET_A, canonical.timestamp);
    assert.deepEqual(record, canonical);
    assert.equal(expenseAttempts, 2);
    assert.equal(calls.length, 3);
});

test("api.editExpense sends PATCH /edit with { timestamp, payload } and parses isOperatorInvolved", async () => {
    const ts = "1732416000000-00000000-0000-4000-8000-000000000001";
    const payload = makeEditPayload();

    const calls = mockFetch(() =>
        jsonResponse(
            {
                success: true,
                data: {
                    timestamp: ts,
                    operatorName: "小美",
                    updatedRecord: { 時間戳記: ts },
                    isOperatorInvolved: true,
                },
            },
            200,
        ),
    );

    const savedInvolved = await api.editExpense(SHEET_A, ts, payload, () => true);
    assert.deepEqual(savedInvolved, { result: "saved", isOperatorInvolved: true });
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/edit");
    assert.equal(url.searchParams.get("sheetId"), SHEET_A);
    assert.equal(calls[0].init?.method, "PATCH");
    assert.equal(calls[0].init?.credentials, "include");
    assert.equal(calls[0].init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
        timestamp: ts,
        payload,
    });

    // isOperatorInvolved: false
    mockFetch(() =>
        jsonResponse(
            {
                success: true,
                data: {
                    timestamp: ts,
                    operatorName: "小美",
                    updatedRecord: null,
                    isOperatorInvolved: false,
                },
            },
            200,
        ),
    );
    const savedNotInvolved = await api.editExpense(
        SHEET_A,
        ts,
        payload,
        () => true,
    );
    assert.deepEqual(savedNotInvolved, {
        result: "saved",
        isOperatorInvolved: false,
    });

    // Missing or non-boolean isOperatorInvolved defaults safely to true.
    for (const data of [{ timestamp: ts }, null, { isOperatorInvolved: "false" }]) {
        mockFetch(() => jsonResponse({ success: true, data }, 200));
        const res = await api.editExpense(SHEET_A, ts, payload, () => true);
        assert.deepEqual(res, { result: "saved", isOperatorInvolved: true });
    }
});

test("api.editExpense classifies rejected and unknown responses identically to readExpenseWriteResult", async () => {
    const ts = "ts-1";
    const payload = makeEditPayload();

    // Missing timestamp or sheetId rejects without calling fetch.
    const noFetchCalls = mockFetch(() => jsonResponse({ success: true }, 200));
    assert.deepEqual(
        await api.editExpense(SHEET_A, "  ", payload, () => true),
        { result: "rejected" },
    );
    assert.deepEqual(
        await api.editExpense("  ", ts, payload, () => true),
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
            await api.editExpense(SHEET_A, ts, payload, () => true),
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
            await api.editExpense(SHEET_A, ts, payload, () => true),
            { result: "unknown" },
        );
    }

    mockFetch(() => new Response("not json", { status: 200 }));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, payload, () => true),
        { result: "unknown" },
    );

    mockFetch(() => jsonResponse({ ok: true }, 200));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, payload, () => true),
        { result: "unknown" },
    );

    mockFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, payload, () => true),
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
            { success: true, data: { timestamp: ts, isOperatorInvolved: true } },
            200,
        );
    });
    assert.deepEqual(
        await api.editExpense(SHEET_A, ts, payload, () => true),
        { result: "saved", isOperatorInvolved: true },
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
        await api.editExpense(SHEET_A, ts, payload, () => false),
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
        await api.editExpense(SHEET_A, ts, payload, () => true),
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
    assert.equal(getExpenseDialogTitle("loading-edit"), "編輯支出");
    assert.equal(getExpenseDialogTitle("edit"), "編輯支出");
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

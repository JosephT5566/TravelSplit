import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateExpenseSplit } from "../src/utils/expenseSplits.ts";

function specificSplit(amount: string, amounts: Record<string, string>) {
    return evaluateExpenseSplit({
        amount,
        exchangeRate: 1,
        method: { kind: "specific", amounts },
    });
}

test("specified decimal shares add up exactly before conversion", () => {
    assert.deepEqual(specificSplit("0.30", { a: "0.10", b: "0.20", c: "" }), {
        kind: "valid",
        summary: "0.30",
        splits: { a: 0.1, b: 0.2 },
    });
});

test("specified shares report real differences across decimal precisions", () => {
    assert.deepEqual(specificSplit("0.30", { a: "0.10", b: "0.19" }), {
        kind: "mismatch",
        summary: "0.29",
        direction: "under",
        difference: "0.01",
    });
    assert.deepEqual(specificSplit("0.30", { a: "0.10", b: "0.21" }), {
        kind: "mismatch",
        summary: "0.31",
        direction: "over",
        difference: "0.01",
    });
    assert.deepEqual(specificSplit("3e-1", { a: "0.10", b: "0.201" }), {
        kind: "mismatch",
        summary: "0.301",
        direction: "over",
        difference: "0.001",
    });
});

test("equal splitting requires a participant and succeeds corrected", () => {
    const expense = { amount: "0.30", exchangeRate: 1 };
    assert.deepEqual(
        evaluateExpenseSplit({
            ...expense,
            method: { kind: "equally", participants: [] },
        }),
        { kind: "no-participants", summary: null },
    );
    assert.deepEqual(
        evaluateExpenseSplit({
            ...expense,
            method: { kind: "equally", participants: ["b"] },
        }),
        { kind: "valid", summary: null, splits: { b: 0.3 } },
    );
});

test("switching away from an overallocated specified split allows equal splitting", () => {
    const expense = { amount: "0.31", exchangeRate: 1 };
    const amounts = { a: "0.30", b: "0.20" };
    assert.equal(specificSplit(expense.amount, amounts).kind, "mismatch");
    assert.deepEqual(
        evaluateExpenseSplit({
            ...expense,
            method: { kind: "equally", participants: ["a", "b"] },
        }),
        { kind: "valid", summary: null, splits: { a: 0.16, b: 0.15 } },
    );
});

test("a single beneficiary receives the full amount at the common conversion precision", () => {
    assert.deepEqual(
        evaluateExpenseSplit({
            amount: "10.51",
            exchangeRate: 0.317,
            method: { kind: "single", email: "companion@example.test" },
        }),
        { kind: "valid", summary: null, splits: { "companion@example.test": 3.33 } },
    );
});

test("all split modes round the same half-cent total once", () => {
    const expense = { amount: "3", exchangeRate: 0.215 };
    assert.deepEqual(
        evaluateExpenseSplit({ ...expense, method: { kind: "single", email: "a" } }),
        { kind: "valid", summary: null, splits: { a: 0.65 } },
    );
    const splits = { a: 0.22, b: 0.22, c: 0.21 };
    assert.deepEqual(
        evaluateExpenseSplit({
            ...expense,
            method: { kind: "equally", participants: ["c", "b", "a"] },
        }),
        { kind: "valid", summary: null, splits },
    );
    assert.deepEqual(
        evaluateExpenseSplit({
            ...expense,
            method: { kind: "specific", amounts: { b: "1", a: "1", c: "1" } },
        }),
        { kind: "valid", summary: "3.00", splits },
    );
});

test("specified shares receive leftover cents in fractional remainder order", () => {
    assert.deepEqual(
        evaluateExpenseSplit({
            amount: "10",
            exchangeRate: 0.003,
            method: { kind: "specific", amounts: { a: "1", b: "5", c: "4" } },
        }),
        { kind: "valid", summary: "10.00", splits: { a: 0, b: 0.02, c: 0.01 } },
    );
});

test("an equal split keeps all selected members when only one cent is available", () => {
    assert.deepEqual(
        evaluateExpenseSplit({
            amount: "0.01",
            exchangeRate: 1,
            method: { kind: "equally", participants: ["c", "a", "b"] },
        }),
        { kind: "valid", summary: null, splits: { a: 0.01, b: 0, c: 0 } },
    );
});

test("invalid rates and duplicate participants cannot produce a valid split", () => {
    for (const exchangeRate of [0, -1, Infinity, NaN]) {
        assert.equal(evaluateExpenseSplit({
            amount: "1",
            exchangeRate,
            method: { kind: "equally", participants: ["a", "b"] },
        }).kind, "invalid-splits");
    }
    assert.equal(evaluateExpenseSplit({
        amount: "1",
        exchangeRate: 1,
        method: { kind: "equally", participants: ["a", "a"] },
    }).kind, "invalid-splits");
});

import {
    filterInvolvedExpenses,
    getExpenseShares,
    getMyShare,
    isExpenseInvolved,
} from "../src/utils/expenseSplits.ts";

const MEI = "xiaomei@example.com";
const MING = "xiaoming@example.com";
const HUA = "xiaohua@example.com";

test("getExpenseShares derives TWD shares from calculation for all split kinds", () => {
    assert.deepEqual(
        getExpenseShares({
            payer: MEI,
            calculation: { amount: "3600", exchangeRate: "0.215", method: { kind: "equally", participants: [MEI, MING] } },
        }),
        { [MEI]: 387, [MING]: 387 },
    );
    assert.deepEqual(
        getExpenseShares({
            payer: MEI,
            calculation: { amount: "1000", exchangeRate: "0.2", method: { kind: "single", email: MING } },
        }),
        { [MING]: 200 },
    );
    assert.deepEqual(
        getExpenseShares({
            payer: MING,
            calculation: { amount: "1000", exchangeRate: "0.2", method: { kind: "specific", amounts: { [MEI]: "400", [MING]: "600", [HUA]: "0" } } },
        }),
        { [MEI]: 80, [MING]: 120 },
    );
});

test("getExpenseShares returns no shares for an unusable calculation", () => {
    assert.deepEqual(getExpenseShares({ payer: MEI, calculation: null }), {});
    assert.deepEqual(
        getExpenseShares({
            payer: MEI,
            calculation: { amount: "100", exchangeRate: "1", method: { kind: "specific", amounts: { [MEI]: "50" } } },
        }),
        {},
    );
});

test("getMyShare and isExpenseInvolved cover payer and participant views", () => {
    const payerCovers = {
        payer: MEI,
        calculation: { amount: "100", exchangeRate: "1", method: { kind: "single" as const, email: MING } },
    };
    assert.equal(getMyShare(payerCovers, MEI), 0);
    assert.equal(getMyShare(payerCovers, MING), 100);
    assert.equal(isExpenseInvolved(payerCovers, MEI), true); // payer without a share
    assert.equal(isExpenseInvolved(payerCovers, MING), true); // participant
    assert.equal(isExpenseInvolved(payerCovers, HUA), false);
    assert.equal(isExpenseInvolved(payerCovers, ""), false);
});

test("filterInvolvedExpenses keeps only expenses the user paid for or shares in", () => {
    const mine = { timestamp: "1", payer: MEI, calculation: { amount: "100", exchangeRate: "1", method: { kind: "equally" as const, participants: [MEI, MING] } } };
    const others = { timestamp: "2", payer: MING, calculation: { amount: "100", exchangeRate: "1", method: { kind: "single" as const, email: HUA } } };
    const zeroShare = { timestamp: "3", payer: MING, calculation: { amount: "100", exchangeRate: "1", method: { kind: "specific" as const, amounts: { [MING]: "100", [MEI]: "0" } } } };
    assert.deepEqual(filterInvolvedExpenses([mine, others, zeroShare], MEI).map((e) => e.timestamp), ["1"]);
    assert.deepEqual(filterInvolvedExpenses([mine, others, zeroShare], HUA).map((e) => e.timestamp), ["2"]);
    assert.deepEqual(filterInvolvedExpenses(undefined, MEI), []);
    assert.deepEqual(filterInvolvedExpenses([mine], null), []);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateSettlements } from "../src/utils/settlements.ts";
import type { ExpenseCalculation } from "../src/utils/expenseSplits.ts";

const users = { a: "A", b: "B", c: "C" };

// Shares come only from `calculation` (rate 1 keeps TWD equal to the original amount).
function record(payer: string, amount: string, method: ExpenseCalculation["method"]) {
    return { payer, calculation: { amount, exchangeRate: "1", method } };
}

const aPaid = record("a", "100", { kind: "equally", participants: ["a", "b"] });
const bPaid = record("b", "100", { kind: "equally", participants: ["a", "b"] });

test("payer and participant see opposite signs for the same debt", () => {
    assert.deepEqual(calculateSettlements({ expenses: [aPaid], currentUserEmail: "a", users }), [
        { email: "b", balance: 50 },
    ]);
    assert.deepEqual(calculateSettlements({ expenses: [aPaid], currentUserEmail: "b", users }), [
        { email: "a", balance: -50 },
    ]);
    assert.deepEqual(calculateSettlements({ expenses: [bPaid], currentUserEmail: "a", users }), [
        { email: "b", balance: -50 },
    ]);
    assert.deepEqual(calculateSettlements({ expenses: [bPaid], currentUserEmail: "b", users }), [
        { email: "a", balance: 50 },
    ]);
});

test("equal expenses paid by opposite users cancel for both", () => {
    for (const currentUserEmail of ["a", "b"]) {
        assert.deepEqual(calculateSettlements({ expenses: [aPaid, bPaid], currentUserEmail, users }), []);
    }
});

test("an expense the user is not involved in is ignored", () => {
    const unrelated = record("b", "100", { kind: "equally", participants: ["b", "c"] });
    assert.deepEqual(calculateSettlements({ expenses: [aPaid, unrelated], currentUserEmail: "a", users }), [
        { email: "b", balance: 50 },
    ]);
    assert.deepEqual(calculateSettlements({ expenses: [unrelated], currentUserEmail: "a", users }), []);
});

test("a payer can cover other members without taking a share", () => {
    const expense = record("a", "100", { kind: "equally", participants: ["b", "c"] });
    assert.deepEqual(calculateSettlements({ expenses: [expense], currentUserEmail: "a", users }), [
        { email: "b", balance: 50 },
        { email: "c", balance: 50 },
    ]);
});

test("a participant owes only their share, and only to the payer (specific split)", () => {
    const expense = record("b", "100", { kind: "specific", amounts: { a: "30", b: "20", c: "50" } });
    assert.deepEqual(calculateSettlements({ expenses: [expense], currentUserEmail: "a", users }), [
        { email: "b", balance: -30 },
    ]);
});

test("a single beneficiary owes the whole converted amount", () => {
    const expense = {
        payer: "a",
        calculation: { amount: "1000", exchangeRate: "0.215", method: { kind: "single" as const, email: "b" } },
    };
    assert.deepEqual(calculateSettlements({ expenses: [expense], currentUserEmail: "a", users }), [
        { email: "b", balance: 215 },
    ]);
    assert.deepEqual(calculateSettlements({ expenses: [expense], currentUserEmail: "b", users }), [
        { email: "a", balance: -215 },
    ]);
});

test("rounding the net avoids a zero amount with a payment direction", () => {
    const expenses = [
        record("a", "0.1", { kind: "single", email: "b" }),
        record("a", "0.2", { kind: "single", email: "b" }),
        record("b", "0.3", { kind: "single", email: "a" }),
    ];
    assert.deepEqual(calculateSettlements({ expenses, currentUserEmail: "a", users }), []);
});

test("rows with an unknown payer or participant are safe to read", () => {
    const unknownPayer = record("former", "100", { kind: "specific", amounts: { a: "90", b: "10" } });
    const unknownParticipant = record("a", "100", { kind: "specific", amounts: { b: "50", former: "50" } });
    assert.deepEqual(calculateSettlements({
        expenses: [unknownPayer, unknownParticipant],
        currentUserEmail: "a",
        users,
    }), [{ email: "b", balance: 50 }]);
});

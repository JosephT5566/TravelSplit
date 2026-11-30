import assert from "node:assert/strict";
import { test } from "node:test";
import {
    buildSettlementView,
    computeGreedyTransfers,
    isSettlement,
} from "../src/utils/settlements.ts";
import type { Settlement } from "../src/types.ts";

// Same cases as google-api-gcf settlement.test.js (computeGreedyTransfers).
test("computeGreedyTransfers matches the backend greedy rule", () => {
    assert.deepEqual(computeGreedyTransfers([]), []);
    assert.deepEqual(
        computeGreedyTransfers([
            { email: "a@example.com", netCents: 50000 },
            { email: "b@example.com", netCents: -50000 },
        ]),
        [{ from: "b@example.com", to: "a@example.com", amount: 500 }],
    );
    assert.deepEqual(
        computeGreedyTransfers([
            { email: "a@example.com", netCents: -3000 },
            { email: "b@example.com", netCents: 1000 },
            { email: "c@example.com", netCents: 2000 },
        ]),
        [
            { from: "a@example.com", to: "c@example.com", amount: 20 },
            { from: "a@example.com", to: "b@example.com", amount: 10 },
        ],
    );
    assert.deepEqual(
        computeGreedyTransfers([
            { email: "d@example.com", netCents: 1001 },
            { email: "c@example.com", netCents: 1001 },
            { email: "b@example.com", netCents: -1001 },
            { email: "a@example.com", netCents: -1001 },
        ]),
        [
            { from: "a@example.com", to: "c@example.com", amount: 10.01 },
            { from: "b@example.com", to: "d@example.com", amount: 10.01 },
        ],
    );
    assert.deepEqual(
        computeGreedyTransfers([
            { email: "a@example.com", netCents: 1 },
            { email: "b@example.com", netCents: -2 },
        ]),
        [{ from: "b@example.com", to: "a@example.com", amount: 0.01 }],
    );
});

const settlement: Settlement = {
    members: [
        { email: "a@example.com", name: "小美", paid: 1000, owed: 333.33, net: 666.67 },
        { email: "b@example.com", name: "小明", paid: 600, owed: 333.33, net: 266.67 },
        { email: "c@example.com", name: "小華", paid: 0, owed: 533.33, net: -533.33 },
        { email: "d@example.com", name: "", paid: 0, owed: 400, net: -400 },
    ],
    transfers: [
        { from: "c@example.com", to: "a@example.com", amount: 533.33 },
        { from: "d@example.com", to: "b@example.com", amount: 266.67 },
        { from: "d@example.com", to: "a@example.com", amount: 133.33 },
    ],
};

test("isSettlement accepts the GET /settlement shape and rejects others", () => {
    assert.equal(isSettlement(settlement), true);
    assert.equal(isSettlement({ members: [], transfers: [] }), true);
    for (const bad of [
        null,
        [],
        { members: [] },
        { members: [{ email: "a", name: "A", paid: "1", owed: 0, net: 0 }], transfers: [] },
        { members: [], transfers: [{ from: "a", to: "b", amount: 0 }] },
        { members: [], transfers: [{ from: "a", to: "b", amount: Number.NaN }] },
    ]) {
        assert.equal(isSettlement(bad), false, JSON.stringify(bad));
    }
});

test("buildSettlementView renders the API transfers and nets as-is, marking my rows", () => {
    const view = buildSettlementView(
        settlement,
        { "d@example.com": "小凱" },
        "d@example.com",
    );
    // Every transfer from the API, in API order; nothing recomputed locally.
    assert.deepEqual(
        view.transfers.map(({ fromName, toName, amount, involvesMe }) => [fromName, toName, amount, involvesMe]),
        [
            ["小華", "小美", 533.33, null],
            ["小凱", "小明", 266.67, "from"],
            ["小凱", "小美", 133.33, "from"],
        ],
    );
    assert.deepEqual(
        view.members.map(({ email, net, isMe }) => [email, net, isMe]),
        [
            ["a@example.com", 666.67, false],
            ["b@example.com", 266.67, false],
            ["c@example.com", -533.33, false],
            ["d@example.com", -400, true],
        ],
    );
    // Name fallback: response name, then config users, then email.
    const fallback = buildSettlementView(
        { members: [], transfers: [{ from: "x@example.com", to: "y@example.com", amount: 1 }] },
        { "x@example.com": "小X" },
        "y@example.com",
    );
    assert.deepEqual(
        fallback.transfers.map(({ fromName, toName, involvesMe }) => [fromName, toName, involvesMe]),
        [["小X", "y@example.com", "to"]],
    );
    assert.deepEqual(buildSettlementView({ members: [], transfers: [] }, undefined, undefined).transfers, []);
});

import type { Expense, SheetConfig } from "../types";
import { getExpenseShares, isExpenseInvolved } from "./expenseSplits.ts";

export function calculateSettlements({
    expenses,
    currentUserEmail,
    users,
}: {
    expenses: readonly Pick<Expense, "payer" | "calculation">[];
    currentUserEmail: string;
    users: SheetConfig["users"];
}) {
    const balances = new Map(
        Object.keys(users)
            .filter((email) => email !== currentUserEmail)
            .map((email) => [email, 0]),
    );

    for (const expense of expenses) {
        if (!isExpenseInvolved(expense, currentUserEmail)) continue;
        const payerEmail = expense.payer;
        if (!Object.hasOwn(users, payerEmail)) continue;
        const shares = getExpenseShares(expense);

        if (payerEmail === currentUserEmail) {
            for (const [email, share] of Object.entries(shares)) {
                const balance = balances.get(email);
                if (balance !== undefined) {
                    balances.set(email, balance + share);
                }
            }
        } else {
            // A participant owes their own share to the payer.
            const balance = balances.get(payerEmail) ?? 0;
            balances.set(payerEmail, balance - (shares[currentUserEmail] ?? 0));
        }
    }

    return Array.from(balances, ([email, total]) => ({
        email,
        // Round the net amount once, at the precision shown in the summary.
        balance: Number(total.toFixed(2)),
    })).filter(({ balance }) => balance !== 0);
}

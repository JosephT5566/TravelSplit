import type { SheetConfig, Settlement, SettlementTransfer } from "../types";

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);

export function isSettlement(value: unknown): value is Settlement {
    if (typeof value !== "object" || value === null) return false;
    const { members, transfers } = value as Partial<Settlement>;
    return (
        Array.isArray(members) &&
        members.every(
            (member) =>
                typeof member?.email === "string" &&
                typeof member.name === "string" &&
                isFiniteNumber(member.paid) &&
                isFiniteNumber(member.owed) &&
                isFiniteNumber(member.net),
        ) &&
        Array.isArray(transfers) &&
        transfers.every(
            (transfer) =>
                typeof transfer?.from === "string" &&
                typeof transfer.to === "string" &&
                isFiniteNumber(transfer.amount) &&
                transfer.amount > 0,
        )
    );
}

/**
 * Same greedy rule as google-api-gcf `computeGreedyTransfers` (kept for parity tests;
 * the summary renders the API's `transfers`): in integer cents, the most negative
 * member pays the most positive one (ties by email), until either side is empty.
 */
export function computeGreedyTransfers(
    nets: readonly { email: string; netCents: number }[],
): SettlementTransfer[] {
    const byDebt = (a: { email: string; cents: number }, b: { email: string; cents: number }) =>
        a.cents - b.cents || (a.email < b.email ? -1 : a.email > b.email ? 1 : 0);
    const byCredit = (a: { email: string; cents: number }, b: { email: string; cents: number }) =>
        b.cents - a.cents || (a.email < b.email ? -1 : a.email > b.email ? 1 : 0);
    const debtors = nets
        .filter(({ netCents }) => netCents < 0)
        .map(({ email, netCents }) => ({ email, cents: netCents }));
    const creditors = nets
        .filter(({ netCents }) => netCents > 0)
        .map(({ email, netCents }) => ({ email, cents: netCents }));

    const transfers: SettlementTransfer[] = [];
    while (debtors.length > 0 && creditors.length > 0) {
        debtors.sort(byDebt);
        creditors.sort(byCredit);
        const debtor = debtors[0];
        const creditor = creditors[0];
        const cents = Math.min(-debtor.cents, creditor.cents);
        transfers.push({ from: debtor.email, to: creditor.email, amount: cents / 100 });
        debtor.cents += cents;
        creditor.cents -= cents;
        if (debtor.cents === 0) debtors.shift();
        if (creditor.cents === 0) creditors.shift();
    }
    return transfers;
}

export type SettlementTransferRow = SettlementTransfer & {
    fromName: string;
    toName: string;
    involvesMe: "from" | "to" | null;
};

export type SettlementMemberRow = Settlement["members"][number] & { isMe: boolean };

/** Display rows for the /summary card, straight from the GET /settlement response. */
export function buildSettlementView(
    settlement: Settlement,
    users: SheetConfig["users"] | undefined,
    myEmail: string | undefined,
): { transfers: SettlementTransferRow[]; members: SettlementMemberRow[] } {
    const names = new Map(settlement.members.map(({ email, name }) => [email, name]));
    const nameOf = (email: string) => names.get(email) || users?.[email] || email;
    return {
        transfers: settlement.transfers.map((transfer) => ({
            ...transfer,
            fromName: nameOf(transfer.from),
            toName: nameOf(transfer.to),
            involvesMe:
                transfer.from === myEmail ? "from" : transfer.to === myEmail ? "to" : null,
        })),
        members: settlement.members.map((member) => ({
            ...member,
            isMe: member.email === myEmail,
        })),
    };
}

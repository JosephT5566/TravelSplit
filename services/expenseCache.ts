import type { QueryClient } from "@tanstack/react-query";
import type { DeleteExpenseOutcome, Expense, ExpenseWriteOutcome } from "../src/types";
import { EXPENSES_KEY, SETTLEMENT_KEY } from "./cacheKeys";
import logger from "@/src/utils/logger";
import {
    removeExpenseFromList,
    upsertExpenseInList,
} from "@/src/utils/expenseEdit";

export const getExpensesQueryKey = (sheetId: string | null | undefined) =>
    [EXPENSES_KEY, sheetId] as const;

export const getSettlementQueryKey = (sheetId: string | null | undefined) =>
    [SETTLEMENT_KEY, sheetId] as const;

/** Apply a write outcome to the trip's cached canonical list, then refetch in the background. */
export function applyExpenseOutcomeToCache(
    queryClient: QueryClient,
    sheetId: string,
    outcome:
        | ExpenseWriteOutcome
        | DeleteExpenseOutcome
        | { result: "deleted"; timestamp: string },
) {
    const queryKey = getExpensesQueryKey(sheetId);
    if (outcome.result === "saved") {
        queryClient.setQueryData<Expense[]>(queryKey, (old) =>
            upsertExpenseInList(old, outcome.record),
        );
    } else if (outcome.result === "deleted") {
        queryClient.setQueryData<Expense[]>(queryKey, (old) =>
            removeExpenseFromList(old, outcome.timestamp),
        );
    } else if (outcome.result === "conflict") {
        const { current } = outcome;
        if (current) {
            queryClient.setQueryData<Expense[]>(queryKey, (old) =>
                upsertExpenseInList(old, current),
            );
        }
    } else {
        return;
    }
    void queryClient
        .invalidateQueries({ queryKey, exact: true })
        .catch((error) => logger.error("Could not refresh expenses.", error));
    // Any confirmed change (or a conflict revealing one) can change the trip settlement.
    void queryClient
        .invalidateQueries({ queryKey: getSettlementQueryKey(sheetId), exact: true })
        .catch((error) => logger.error("Could not refresh settlement.", error));
}

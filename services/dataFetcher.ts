import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import {
    Expense,
    Settlement,
    SheetConfig,
    AddExpenseRequest,
    DeleteExpenseOutcome,
    EditExpenseInput,
    ExpenseWriteOutcome,
    TodoItem,
} from "../src/types";
import { api } from "./api";
import { useAuthState } from "../src/stores/AuthStore";
import { EXPENSES_STALE_TIME_MS, SHEET_CONFIG_KEY } from "./cacheKeys";
import {
    applyExpenseOutcomeToCache,
    getExpensesQueryKey,
    getSettlementQueryKey,
} from "./expenseCache";
import { createTodosQueryOptions } from "./todoCache";
import logger from "@/src/utils/logger";
import {
    getActiveSheetIdOrNull,
    isSheetSelectionRequired,
} from "@/src/utils/sheetSelection";
import { useSelectedSheetId } from "@/src/hooks/useSelectedSheetId";

// AppConfig hooks
export const useGetSheetConfig = () => {
    const { isSignedIn } = useAuthState();
    const selectedSheetId = useSelectedSheetId();
    const canFetchSheetConfig =
        isSignedIn && (!isSheetSelectionRequired() || !!selectedSheetId);

    return useQuery<SheetConfig, Error>({
        queryKey: [SHEET_CONFIG_KEY, selectedSheetId],
        queryFn: () => api.getSheetConfig(selectedSheetId || undefined),
        enabled: canFetchSheetConfig,
    });
};

// Expenses hooks
export const useExpensesQuery = () => {
    const { user, isSignedIn } = useAuthState();
    const selectedSheetId = useSelectedSheetId();

    return useQuery<Expense[], Error>({
        queryKey: getExpensesQueryKey(selectedSheetId),
        queryFn: ({ signal }) => {
            if (!selectedSheetId) {
                return Promise.resolve([]);
            }
            return api.getExpenses(selectedSheetId, signal);
        },
        enabled: isSignedIn && !!selectedSheetId && !!user?.email,
        staleTime: EXPENSES_STALE_TIME_MS,
        retry: 3,
    });
};

// GET /settlement for the whole trip (no email in the key). Refreshed after expense writes.
export const useSettlementQuery = () => {
    const { user, isSignedIn } = useAuthState();
    const selectedSheetId = useSelectedSheetId();

    return useQuery<Settlement, Error>({
        queryKey: getSettlementQueryKey(selectedSheetId),
        queryFn: ({ signal }) => {
            if (!selectedSheetId) {
                return Promise.reject(new Error("No sheet selected."));
            }
            return api.getSettlement(selectedSheetId, signal);
        },
        enabled: isSignedIn && !!selectedSheetId && !!user?.email,
        staleTime: EXPENSES_STALE_TIME_MS,
        retry: 3,
    });
};

function useIsActiveRef() {
    const isActive = useRef(false);
    useLayoutEffect(() => {
        isActive.current = true;
        return () => {
            isActive.current = false;
        };
    }, []);
    return isActive;
}

export const useAddExpense = (sheetId: string) => {
    const queryClient = useQueryClient();
    const isActive = useIsActiveRef();

    return useMutation<ExpenseWriteOutcome, Error, AddExpenseRequest>({
        mutationFn: (expense) =>
            api.addExpense(expense, sheetId, () =>
                isActive.current && getActiveSheetIdOrNull() === sheetId,
            ),
        networkMode: "always",
        retry: false,
        onSuccess: (outcome) => applyExpenseOutcomeToCache(queryClient, sheetId, outcome),
    });
};

export const useEditExpense = (sheetId: string) => {
    const queryClient = useQueryClient();
    const isActive = useIsActiveRef();

    return useMutation<ExpenseWriteOutcome, Error, EditExpenseInput>({
        mutationFn: ({ timestamp, updatedAt, payload }) =>
            api.editExpense(
                sheetId,
                timestamp,
                updatedAt,
                payload,
                () => isActive.current && getActiveSheetIdOrNull() === sheetId,
            ),
        networkMode: "always",
        retry: false,
        onSuccess: (outcome) => applyExpenseOutcomeToCache(queryClient, sheetId, outcome),
    });
};

export const useDeleteExpense = () => {
    const queryClient = useQueryClient();

    return useMutation<
        DeleteExpenseOutcome,
        Error,
        { sheetId: string; timestamp: string; updatedAt: string }
    >({
        mutationFn: ({ sheetId, timestamp, updatedAt }) =>
            api.deleteExpense(sheetId, timestamp, updatedAt),
        onSuccess: (outcome, { sheetId }) => {
            logger.log("Deleted expense outcome:", outcome);
            applyExpenseOutcomeToCache(queryClient, sheetId, outcome);
        },
    });
};

// Todos hooks
export const useTodosQuery = (
    sheetId: string | null | undefined,
    ownerEmail: string | null | undefined,
) => {
    const { isSignedIn } = useAuthState();

    return useQuery<TodoItem[], Error>(
        createTodosQueryOptions({
            sheetId,
            ownerEmail,
            isSignedIn,
        }),
    );
};

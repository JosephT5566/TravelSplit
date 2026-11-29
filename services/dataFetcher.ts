import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import {
    Expense,
    SheetConfig,
    AddExpenseRequest,
    EditExpenseInput,
    EditExpenseWriteResult,
    ExpenseWriteResult,
    DeleteExpenseResponse,
    TodoItem,
} from "../src/types";
import { api } from "./api";
import { useAuthState } from "../src/stores/AuthStore";
import { useConfig } from "../src/stores/ConfigStore";
import { EXPENSES_KEY, SHEET_CONFIG_KEY } from "./cacheKeys";
import { createTodosQueryOptions } from "./todoCache";
import logger from "@/src/utils/logger";
import { applyEditSuccessToExpenses } from "@/src/utils/expenseEdit";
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
    const { sheetConfig, isInitialized } = useConfig();
    const selectedSheetId = useSelectedSheetId();

    return useQuery<Expense[], Error>({
        queryKey: [EXPENSES_KEY, selectedSheetId, user?.email],
        queryFn: ({ signal }) => {
            if (!selectedSheetId || !user?.email || !sheetConfig?.users) {
                return Promise.resolve([]);
            }
            return api.getExpenses(
                user.email,
                sheetConfig.users,
                selectedSheetId,
                signal,
            );
        },
        enabled:
            isSignedIn &&
            !!selectedSheetId &&
            !!user?.email &&
            // The fallback config has no member names to map split columns.
            isInitialized &&
            !!sheetConfig?.users,
        retry: 3,
    });
};

export const useAddExpense = (sheetId: string, userEmail: string) => {
    const queryClient = useQueryClient();
    const isActive = useRef(false);
    useLayoutEffect(() => {
        isActive.current = true;
        return () => {
            isActive.current = false;
        };
    }, []);

    return useMutation<ExpenseWriteResult, Error, AddExpenseRequest>({
        mutationFn: (expense) =>
            api.addExpense(expense, sheetId, () =>
                isActive.current && getActiveSheetIdOrNull() === sheetId,
            ),
        networkMode: "always",
        retry: false,
        onSuccess: (result) => {
            if (result !== "saved") return;

            // /data is authoritative for which expenses this user can see.
            const filter = {
                queryKey: [EXPENSES_KEY, sheetId, userEmail],
                exact: true,
            };
            void queryClient.cancelQueries(filter)
                .then(() => queryClient.invalidateQueries(filter))
                .catch((error) => logger.error("Could not refresh saved expenses.", error));
        },
    });
};

export const useEditExpense = (sheetId: string, userEmail: string) => {
    const queryClient = useQueryClient();
    const isActive = useRef(false);
    useLayoutEffect(() => {
        isActive.current = true;
        return () => {
            isActive.current = false;
        };
    }, []);

    return useMutation<EditExpenseWriteResult, Error, EditExpenseInput>({
        mutationFn: ({ timestamp, payload }) =>
            api.editExpense(
                sheetId,
                timestamp,
                payload,
                () => isActive.current && getActiveSheetIdOrNull() === sheetId,
            ),
        networkMode: "always",
        retry: false,
        onSuccess: (outcome, { timestamp }) => {
            if (outcome.result !== "saved") return;

            const queryKey = [EXPENSES_KEY, sheetId, userEmail];
            if (outcome.isOperatorInvolved === false) {
                queryClient.setQueryData<Expense[]>(queryKey, (old) =>
                    applyEditSuccessToExpenses(old, {
                        timestamp,
                        isOperatorInvolved: false,
                    }),
                );
            }

            // /data is authoritative for which expenses this user can see.
            const filter = {
                queryKey,
                exact: true,
            };
            void queryClient
                .cancelQueries(filter)
                .then(() => queryClient.invalidateQueries(filter))
                .catch((error) =>
                    logger.error("Could not refresh edited expenses.", error),
                );
        },
    });
};

export const useDeleteExpense = () => {
    const queryClient = useQueryClient();
    const { user } = useAuthState();

    return useMutation<DeleteExpenseResponse, Error, string>({
        mutationFn: async (timestamp) => {
            const response = await api.deleteExpenses(timestamp);
            if (response?.deletedTimestamp !== timestamp || !(response.deletedCount > 0)) {
                throw new Error("Delete response did not confirm the requested expense.");
            }
            return response;
        },
        onSuccess: (response) => {
            logger.log("Deleted expense response:", response);
            const { deletedTimestamp } = response;
            const queryKey = [
                EXPENSES_KEY,
                getActiveSheetIdOrNull(),
                user?.email,
            ];
            queryClient.setQueryData<Expense[]>(
                queryKey,
                (old) => {
                    if (!Array.isArray(old)) {
                        return old;
                    }
                    return old.filter(
                        (expense) => expense.timestamp !== deletedTimestamp
                    );
                }
            );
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

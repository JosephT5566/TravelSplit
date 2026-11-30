"use client";

import React, { createContext, useContext, useCallback, useMemo } from "react";
import { useExpensesQuery } from "../../services/dataFetcher";
import { useAuthState } from "./AuthStore";
import { filterInvolvedExpenses } from "../utils/expenseSplits";
import { Expense, ApiState } from "../types";
import {
    clearUserQueryCaches,
    queryClient,
} from "../../services/queryClient";

interface ExpensesContextValue {
    /** Only the expenses the current user paid for or shares in. */
    expenses: Expense[];
    /** Every canonical record in the trip (the cached source). */
    allExpenses: Expense[];
    apiState: ApiState;
    refreshExpenses: (options?: { force?: boolean }) => Promise<void>;
}

const ExpensesContext = createContext<ExpensesContextValue | undefined>(
    undefined
);

export function clearExpensesCache() {
    clearUserQueryCaches(queryClient);
}

export function ExpensesProvider({ children }: { children: React.ReactNode }) {
    const {
        data: expenses,
        isFetching,
        isEnabled,
        error,
        refetch,
    } = useExpensesQuery();
    const { user } = useAuthState();
    const userEmail = user?.email;
    const involvedExpenses = useMemo(
        () => filterInvolvedExpenses(expenses, userEmail),
        [expenses, userEmail],
    );

    const apiState: ApiState = useMemo(
        () => ({
            isFetching,
            error: error?.message || null,
            lastUpdated: null, // This can be improved with query's dataUpdatedAt
        }),
        [isFetching, error]
    );

    const refreshExpenses = useCallback(async () => {
        if (isEnabled) {
            await refetch();
        }
    }, [isEnabled, refetch]);

    const value = useMemo(
        () => ({
            expenses: involvedExpenses,
            allExpenses: expenses || [],
            apiState,
            refreshExpenses,
        }),
        [involvedExpenses, expenses, apiState, refreshExpenses]
    );

    return (
        <ExpensesContext.Provider value={value}>
            {children}
        </ExpensesContext.Provider>
    );
}

export function useExpenses() {
    const context = useContext(ExpensesContext);
    if (!context) {
        throw new Error("useExpenses must be used within an ExpensesProvider");
    }
    return context;
}

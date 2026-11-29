import type { ExpenseCalculation } from "./utils/expenseSplits";

export type Expense = {
    timestamp: string;
    date: string;
    itemName: string;
    category: string;
    payer: string;
    amount: number;
    currency: string;
    splitsJson: Record<string, number>;
    exchangeRate: number;
};

// RawExpense represents the data structure directly from the Google Cloud Function's sheet.
// It uses Chinese keys and may contain additional fields not directly mapped to 'Expense'.
export interface RawExpense {
    "時間戳記": string;
    "日期": string;
    "星期": string;
    "類別": string;
    "品項": string;
    "金額": string | number;
    "貨幣": string;
    "匯率": string | number;
    "付款人": string;
    "個人小記": string | number;
    "已結算": string;
    [key: string]: string | number | null; // For dynamic user columns and other potential fields
}

export type ExpenseWriteResult = "saved" | "rejected" | "unknown";

export type DeleteExpenseResponse = {
    message: string;
    deletedTimestamp: string;
    deletedCount: number;
};

export type ExpensesResponse = AppScriptResponse<Expense[]>;

export type AddExpenseRequest = Omit<Expense, "timestamp"> & {
    calculation: ExpenseCalculation;
};

export type CanonicalExpenseRecord = {
    timestamp: string;
    date: string;
    itemName: string;
    category: string;
    payer: string;
    payerName: string;
    amount: number | null;
    currency: string;
    exchangeRate: number | null;
    settled: boolean;
    calculation: ExpenseCalculation | null;
    shares?: Record<string, number> | null;
};

export type EditExpenseInput = {
    timestamp: string;
    payload: AddExpenseRequest;
};

export type EditExpenseWriteResult =
    | { result: "saved"; isOperatorInvolved: boolean }
    | { result: "rejected" | "unknown"; isOperatorInvolved?: undefined };

export type AppScriptResponse<T, E = string> =
    | { ok: true; result: T }
    | { ok: false; error?: E };

export type SuccessResponse<T> = Extract<AppScriptResponse<T>, { ok: true }>;
export type FailureResponse<E = string> = Extract<
    AppScriptResponse<never, E>,
    { ok: false }
>;

// type guard
export const isSuccess = <T, E = string>(
    r: AppScriptResponse<T, E>
): r is SuccessResponse<T> => r.ok;
export const isFailure = <T, E = string>(
    r: AppScriptResponse<T, E>
): r is FailureResponse<E> => !r.ok;

export type User = {
    email: string;
    name: string;
    picture?: string;
};

export type ApiState = {
    isFetching: boolean;
    error: string | null;
    lastUpdated: number | null;
};

export type AppConfig = {
    theme: string;
};

export type SheetConfig = {
    tripName?: string;
    startDate: string;
    endDate?: string;
    currencies: Record<string, number>;
    users: Record<string, string>;
    categories: string[];
    resources: {
        title?: string;
        url?: string;
        type?: 'google_docs' | 'google_sheets';
    }[];
};

export type TodoItem = {
    id: string;
    ownerEmail: string;
    text: string;
    checked: boolean;
    category?: string;
    createdAt: string;
    updatedAt: string;
};

export type CreateTodoItemInput = {
    text: string;
    checked?: boolean;
    category?: string;
};

export type CreateTodosResponse = {
    items: TodoItem[];
};

export type UpdateTodoRequest = {
    id: string;
    text?: string;
    checked?: boolean;
    category?: string;
};

export type UpdateTodoResponse = {
    item: TodoItem;
};

export type DeleteTodoResponse = {
    deletedId: string;
    deletedItem: TodoItem;
};

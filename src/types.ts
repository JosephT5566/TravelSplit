import type { ExpenseCalculation } from "./utils/expenseSplits";

// Canonical expense record returned by GET /expenses (google-api-gcf#11).
// `payer` and `calculation` use emails; shares are always derived from `calculation`.
export type Expense = {
    timestamp: string;
    date: string;
    itemName: string;
    category: string;
    payer: string;
    payerName: string;
    amount: number;
    currency: string;
    exchangeRate: number;
    settled: boolean;
    calculation: ExpenseCalculation;
    note: string;
    updatedAt: string;
};

export type CanonicalExpenseRecord = Expense;

export type ExpenseWriteResult = "saved" | "rejected" | "unknown";

export type ExpenseWriteOutcome =
    | { result: "saved"; record: Expense }
    | { result: "conflict"; current: Expense | null }
    | { result: "rejected" | "unknown" };

export type DeleteExpenseOutcome =
    | { result: "deleted"; timestamp: string }
    | { result: "conflict"; current: Expense | null };

export type ExpensesResponse = AppScriptResponse<Expense[]>;

// GET /settlement (google-api-gcf#13): computed by the backend from `expenses`,
// excluding settled rows. TWD amounts rounded to 0.01; `net` = paid - owed (positive = receivable).
export type SettlementMember = {
    email: string;
    name: string;
    paid: number;
    owed: number;
    net: number;
};

export type SettlementTransfer = {
    from: string;
    to: string;
    amount: number;
};

export type Settlement = {
    members: SettlementMember[];
    transfers: SettlementTransfer[];
};

export type AddExpenseRequest = {
    date: string;
    itemName: string;
    category: string;
    payer: string;
    amount: number;
    currency: string;
    exchangeRate: number;
    calculation: ExpenseCalculation;
    note?: string;
};

export type EditExpenseInput = {
    timestamp: string;
    updatedAt: string;
    payload: AddExpenseRequest;
};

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
    link?: string;
    createdAt: string;
    updatedAt: string;
};

export type CreateTodoItemInput = {
    text: string;
    checked?: boolean;
    category?: string;
    link?: string;
};

export type CreateTodosResponse = {
    items: TodoItem[];
};

export type UpdateTodoRequest = {
    id: string;
    text?: string;
    checked?: boolean;
    category?: string;
    link?: string;
};

export type UpdateTodoResponse = {
    item: TodoItem;
};

export type DeleteTodoResponse = {
    deletedId: string;
    deletedItem: TodoItem;
};

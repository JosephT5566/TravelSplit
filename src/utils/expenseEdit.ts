import type {
    CanonicalExpenseRecord,
    Expense,
    ExpenseWriteResult,
} from "../types.ts";
import type { ExpenseCalculation } from "./expenseSplits.ts";

export type { CanonicalExpenseRecord };

export type ExpenseFormMode = "add" | "edit";

export type ExpenseDialogMode = "add" | "detail" | "edit";

export type ExpenseSubmitState =
    | ExpenseWriteResult
    | "conflict"
    | "idle"
    | "saving";

export const EXPENSE_CONFLICT_MESSAGE =
    "資料已被其他人更新，已重新載入，請再確認後儲存。";

export type ExpenseFormSubmitFeedback = {
    kind: "error" | "warning";
    message: string;
};

export type ExpenseSplitMode = ExpenseCalculation["method"]["kind"];

export type ExpenseFormDraft = {
    date: string;
    itemName: string;
    category: string;
    amount: string;
    currency: string;
    exchangeRate: string;
    payer: string;
    splitMode: ExpenseSplitMode;
    singleRecipient: string | null;
    selectedUsers: string[];
    specificSplits: Record<string, string>;
    note: string;
};

function formatFiniteNumber(value: number | null | undefined): string {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return "";
    }
    return String(value);
}

function normalizeDateInput(rawDate: string | null | undefined): string {
    if (typeof rawDate !== "string") {
        return "";
    }
    const trimmed = rawDate.trim();
    const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|T|\s)/.exec(trimmed);
    if (!match) {
        return trimmed;
    }
    return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

export function mapExpenseRecordToFormDraft(
    record: CanonicalExpenseRecord,
): ExpenseFormDraft {
    const date = normalizeDateInput(record.date);
    const itemName = typeof record.itemName === "string" ? record.itemName : "";
    const category = typeof record.category === "string" ? record.category : "";
    const currency =
        typeof record.currency === "string" && record.currency.trim()
            ? record.currency.trim()
            : "TWD";
    const payer = typeof record.payer === "string" ? record.payer.trim() : "";
    const note = typeof record.note === "string" ? record.note : "";

    const calc = record.calculation;
    const method =
        calc && typeof calc === "object" && calc.method && typeof calc.method === "object"
            ? calc.method
            : null;

    if (
        calc &&
        method &&
        (method.kind === "single" ||
            method.kind === "equally" ||
            method.kind === "specific")
    ) {
        const amount =
            typeof calc.amount === "string" && calc.amount.trim() !== ""
                ? calc.amount.trim()
                : formatFiniteNumber(record.amount);
        const exchangeRate =
            typeof calc.exchangeRate === "string" && calc.exchangeRate.trim() !== ""
                ? calc.exchangeRate.trim()
                : formatFiniteNumber(record.exchangeRate);

        if (method.kind === "single") {
            const email = typeof method.email === "string" ? method.email.trim() : "";
            return {
                date,
                itemName,
                category,
                amount,
                currency,
                exchangeRate,
                payer,
                splitMode: "single",
                singleRecipient: email && email !== payer ? email : null,
                selectedUsers: [],
                specificSplits: {},
                note,
            };
        }

        if (method.kind === "equally") {
            const participants = Array.isArray(method.participants)
                ? Array.from(
                      new Set(
                          method.participants
                              .map((email) =>
                                  typeof email === "string" ? email.trim() : "",
                              )
                              .filter(Boolean),
                      ),
                  )
                : [];
            return {
                date,
                itemName,
                category,
                amount,
                currency,
                exchangeRate,
                payer,
                splitMode: "equally",
                singleRecipient: null,
                selectedUsers: participants,
                specificSplits: {},
                note,
            };
        }

        const specificSplits: Record<string, string> = {};
        if (method.amounts && typeof method.amounts === "object") {
            for (const [email, value] of Object.entries(method.amounts)) {
                const member = email.trim();
                if (!member) continue;
                specificSplits[member] = value == null ? "" : String(value).trim();
            }
        }
        return {
            date,
            itemName,
            category,
            amount,
            currency,
            exchangeRate,
            payer,
            splitMode: "specific",
            singleRecipient: null,
            selectedUsers: [],
            specificSplits,
            note,
        };
    }

    // Every canonical record has a calculation; never guess a split from totals.
    return {
        date,
        itemName,
        category,
        amount: formatFiniteNumber(record.amount),
        currency,
        exchangeRate: formatFiniteNumber(record.exchangeRate),
        payer,
        splitMode: "specific",
        singleRecipient: null,
        selectedUsers: [],
        specificSplits: {},
        note,
    };
}

/** Insert or replace one canonical record in the cached trip list. */
export function upsertExpenseInList<T extends Pick<Expense, "timestamp">>(
    expenses: T[] | undefined,
    record: T,
): T[] {
    if (!Array.isArray(expenses)) return [record];
    const index = expenses.findIndex(
        (expense) => expense.timestamp === record.timestamp,
    );
    if (index === -1) return [...expenses, record];
    const next = expenses.slice();
    next[index] = record;
    return next;
}

export function removeExpenseFromList<T extends Pick<Expense, "timestamp">>(
    expenses: T[] | undefined,
    timestamp: string,
): T[] | undefined {
    if (!Array.isArray(expenses)) return expenses;
    return expenses.filter((expense) => expense.timestamp !== timestamp);
}

export function getExpenseFormSubmitFeedback(
    mode: ExpenseFormMode,
    submitState: ExpenseSubmitState,
): ExpenseFormSubmitFeedback | null {
    if (submitState === "rejected") {
        return {
            kind: "error",
            message:
                mode === "edit"
                    ? "無法更新支出，請重試。"
                    : "無法新增支出，請重試。",
        };
    }
    if (submitState === "conflict") {
        return { kind: "warning", message: EXPENSE_CONFLICT_MESSAGE };
    }
    if (submitState === "unknown") {
        return {
            kind: "warning",
            message:
                mode === "edit"
                    ? "暫時無法確認是否已儲存。請先查看這個旅程的紀錄，再決定是否再次儲存。"
                    : "暫時無法確認是否已儲存。請先查看這個旅程的紀錄，再決定是否重新新增。",
        };
    }
    return null;
}

export function getExpenseDialogTitle(mode: ExpenseDialogMode): string {
    if (mode === "add") {
        return "新增支出";
    }
    if (mode === "detail") {
        return "支出詳情";
    }
    return "編輯支出";
}

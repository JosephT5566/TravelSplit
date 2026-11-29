import type {
    CanonicalExpenseRecord,
    Expense,
    ExpenseWriteResult,
} from "../types.ts";
import type { ExpenseCalculation } from "./expenseSplits.ts";

export type { CanonicalExpenseRecord };

export type ExpenseFormMode = "add" | "edit";

export type ExpenseDialogMode = "add" | "detail" | "loading-edit" | "edit";

export type ExpenseSubmitState = ExpenseWriteResult | "idle" | "saving";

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
};

const MAX_BIGINT_SCALE = 30;
const EXACT_SHARE_DECIMALS = 4;
const FALLBACK_SHARE_DECIMALS = [2, 4, 6] as const;

type ParsedDecimal = {
    units: bigint;
    scale: number;
};

function parsePositiveDecimal(value: number): ParsedDecimal | null {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return null;
    }
    const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value.toString());
    if (!match) {
        return null;
    }
    const intPart = match[1];
    const fracPart = match[2] ?? "";
    const exponent = Number(match[3] ?? 0);
    const units = BigInt(intPart + fracPart);
    if (units <= 0n) {
        return null;
    }
    const scale = fracPart.length - exponent;
    return { units, scale };
}

function formatBigIntDecimal(units: bigint, scale: number): string {
    if (scale <= 0) {
        return (units * 10n ** BigInt(-scale)).toString();
    }
    const digits = units.toString().padStart(scale + 1, "0");
    const intPart = digits.slice(0, -scale);
    const fracPart = digits.slice(-scale).replace(/0+$/, "");
    return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function formatPositiveNumber(value: number): string {
    const parsed = parsePositiveDecimal(value);
    if (!parsed || Math.abs(parsed.scale) > MAX_BIGINT_SCALE) {
        return String(value);
    }
    return formatBigIntDecimal(parsed.units, parsed.scale);
}

function formatFiniteNumber(value: number | null | undefined): string {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return "";
    }
    if (value > 0) {
        return formatPositiveNumber(value);
    }
    return String(value);
}

function convertTwdShareToCurrencyString(share: number, rate: number): string {
    if (rate === 1) {
        return formatPositiveNumber(share);
    }
    const parsedShare = parsePositiveDecimal(share);
    const parsedRate = parsePositiveDecimal(rate);
    if (!parsedShare || !parsedRate) {
        return String(share / rate);
    }

    const shift = parsedRate.scale - parsedShare.scale;
    if (Math.abs(shift) > MAX_BIGINT_SCALE) {
        return String(share / rate);
    }

    const scaledRatio = (decimals: number): { num: bigint; den: bigint } => {
        const totalShift = shift + decimals;
        if (totalShift >= 0) {
            return {
                num: parsedShare.units * 10n ** BigInt(totalShift),
                den: parsedRate.units,
            };
        }
        return {
            num: parsedShare.units,
            den: parsedRate.units * 10n ** BigInt(-totalShift),
        };
    };

    // Preserve exact terminating quotients up to 4 decimal places (e.g. 1800, 0.125).
    const exact = scaledRatio(EXACT_SHARE_DECIMALS);
    if (exact.num % exact.den === 0n) {
        return formatBigIntDecimal(exact.num / exact.den, EXACT_SHARE_DECIMALS);
    }

    // For non-terminating decimals, round to 2 places (expanding if needed to stay positive).
    for (const decimals of FALLBACK_SHARE_DECIMALS) {
        const { num, den } = scaledRatio(decimals);
        const rounded = (num * 2n + den) / (den * 2n);
        if (rounded > 0n) {
            return formatBigIntDecimal(rounded, decimals);
        }
    }

    return formatPositiveNumber(share / rate);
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

function buildSpecificSplitsFromShares(
    shares: Record<string, number> | null | undefined,
    exchangeRate: number | null | undefined,
): Record<string, string> {
    if (!shares || typeof shares !== "object") {
        return {};
    }
    const hasPositiveRate =
        typeof exchangeRate === "number" &&
        Number.isFinite(exchangeRate) &&
        exchangeRate > 0;

    const result: Record<string, string> = {};
    for (const [email, share] of Object.entries(shares)) {
        if (
            !email ||
            typeof share !== "number" ||
            !Number.isFinite(share) ||
            share <= 0
        ) {
            continue;
        }
        result[email] = hasPositiveRate
            ? convertTwdShareToCurrencyString(share, exchangeRate)
            : formatPositiveNumber(share);
    }
    return result;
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
        };
    }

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
        specificSplits: buildSpecificSplitsFromShares(
            record.shares,
            record.exchangeRate,
        ),
    };
}

export function applyEditSuccessToExpenses<T extends Pick<Expense, "timestamp">>(
    expenses: T[],
    outcome: { timestamp: string; isOperatorInvolved?: boolean },
): T[];
export function applyEditSuccessToExpenses<T extends Pick<Expense, "timestamp">>(
    expenses: T[] | undefined,
    outcome: { timestamp: string; isOperatorInvolved?: boolean },
): T[] | undefined;
export function applyEditSuccessToExpenses<T extends Pick<Expense, "timestamp">>(
    expenses: T[] | undefined,
    {
        timestamp,
        isOperatorInvolved,
    }: {
        timestamp: string;
        isOperatorInvolved?: boolean;
    },
): T[] | undefined {
    if (!Array.isArray(expenses)) {
        return expenses;
    }
    if (isOperatorInvolved === false) {
        return expenses.filter((expense) => expense.timestamp !== timestamp);
    }
    return expenses;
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

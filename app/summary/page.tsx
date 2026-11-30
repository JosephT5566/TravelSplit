"use client";

import React, { useMemo } from "react";
import { RefreshCw, ArrowRight, Info, AlertTriangle } from "lucide-react";
import { ExpenseBarChart } from "../../components/Charts";
import { useExpenses } from "../../src/stores/ExpensesStore";
import { useConfig } from "../../src/stores/ConfigStore";
import { useAuthState } from "../../src/stores/AuthStore";
import { buildSettlementView } from "@/src/utils/settlements";
import { getMyShare } from "@/src/utils/expenseSplits";
import { useSettlementQuery } from "@/services/dataFetcher";

const SummaryPage: React.FC = () => {
    const { expenses, apiState, refreshExpenses } = useExpenses();
    const { user } = useAuthState();
    const { sheetConfig } = useConfig();
    const baseCurrency = "TWD";

    const totalExpense = expenses.reduce((acc, curr) => {
        if (!user) {
            return acc;
        }
        return acc + getMyShare(curr, user.email);
    }, 0);

    const settlementQuery = useSettlementQuery();
    const settlementView = useMemo(
        () =>
            settlementQuery.data
                ? buildSettlementView(settlementQuery.data, sheetConfig?.users, user?.email)
                : null,
        [settlementQuery.data, sheetConfig?.users, user?.email],
    );
    const isRefreshing = apiState.isFetching || settlementQuery.isFetching;
    const refreshAll = () => {
        void refreshExpenses();
        if (!settlementQuery.isFetching) void settlementQuery.refetch();
    };
    const formatTwd = (value: number) => `${baseCurrency} ${Math.abs(value).toFixed(2)}`;

    return (
        <div className="space-y-6 p-4 animate-in fade-in duration-500">
            <div className="flex justify-between items-center">
                <h2 className="text-2xl font-bold text-text-main">Overview</h2>
                <button
                    onClick={refreshAll}
                    disabled={isRefreshing}
                    className={`p-2 rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-colors ${
                        isRefreshing ? "animate-spin" : ""
                    }`}
                    aria-label="Refresh Data"
                >
                    <RefreshCw size={20} />
                </button>
            </div>

            <div className="grid grid-cols-1 gap-4">
                <div className="p-4 bg-surface rounded-xl shadow border-l-4 border-accent transition-colors">
                    <p className="text-sm text-text-muted">Total Spent</p>
                    <p
                        className="text-xl font-bold text-accent truncate"
                        title={`${baseCurrency} ${totalExpense.toFixed(2)}`}
                    >
                        {baseCurrency} {totalExpense.toFixed(2)}
                    </p>
                </div>
            </div>

            <div className="bg-surface p-4 rounded-xl shadow transition-colors border border-border">
                <h3 className="font-semibold mb-4 text-text-main">
                    Category Breakdown
                </h3>
                <ExpenseBarChart expenses={expenses} />
            </div>

            <div className="bg-surface p-4 rounded-xl shadow transition-colors border border-border min-w-0">
                <h3 className="font-semibold mb-4 text-text-main flex items-center justify-between">
                    結算
                    <div
                        className="tooltip tooltip-left text-text-muted cursor-help"
                        data-tip="依 expenses 正式紀錄計算，不含已結算。成員分頁手改匯率只影響該頁，下次儲存會覆寫。"
                    >
                        <Info size={16} />
                    </div>
                </h3>
                {settlementQuery.isError && settlementView && (
                    <p className="mb-3 flex items-center gap-2 text-xs text-warning" role="status">
                        <AlertTriangle size={14} className="shrink-0" />
                        無法更新結算，顯示上次載入的結果。
                    </p>
                )}
                {!settlementView ? (
                    <p className="text-text-muted text-center py-4" role="status">
                        {settlementQuery.isError ? "無法載入結算，請重新整理。" : "計算中…"}
                    </p>
                ) : (
                    <div className="space-y-4">
                        {settlementView.transfers.length > 0 ? (
                            <ul className="space-y-3" aria-label="建議轉帳">
                                {settlementView.transfers.map((transfer) => (
                                    <li
                                        key={`${transfer.from}->${transfer.to}`}
                                        className={`flex items-center justify-between gap-3 p-3 rounded-lg ${
                                            transfer.involvesMe === "from"
                                                ? "bg-red-500/10"
                                                : transfer.involvesMe === "to"
                                                  ? "bg-green-500/10"
                                                  : "bg-base-200/60"
                                        }`}
                                    >
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            <span className="min-w-0 flex-1 truncate font-medium">
                                                {transfer.involvesMe === "from" ? "我" : transfer.fromName}
                                            </span>
                                            <ArrowRight size={16} className="shrink-0 text-text-muted" />
                                            <span className="min-w-0 flex-1 truncate font-medium">
                                                {transfer.involvesMe === "to" ? "我" : transfer.toName}
                                            </span>
                                        </div>
                                        <span
                                            className={`shrink-0 font-bold ${
                                                transfer.involvesMe === "from"
                                                    ? "text-red-500"
                                                    : transfer.involvesMe === "to"
                                                      ? "text-green-500"
                                                      : "text-text-main"
                                            }`}
                                        >
                                            {formatTwd(transfer.amount)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-text-muted text-center py-4">都結清了</p>
                        )}
                        <div>
                            <p className="mb-2 text-xs text-text-muted">每人淨額（正數為應收）</p>
                            <ul className="divide-y divide-border text-sm" aria-label="每人淨額">
                                {settlementView.members.map((member) => (
                                    <li key={member.email} className="flex items-center justify-between gap-3 py-2">
                                        <span className={`min-w-0 truncate ${member.isMe ? "font-semibold" : ""}`}>
                                            {member.isMe ? `${member.name}（我）` : member.name}
                                        </span>
                                        <span
                                            className={`shrink-0 tabular-nums ${
                                                member.net > 0
                                                    ? "text-green-500"
                                                    : member.net < 0
                                                      ? "text-red-500"
                                                      : "text-text-muted"
                                            }`}
                                        >
                                            {member.net > 0 ? "+" : member.net < 0 ? "−" : ""}
                                            {formatTwd(member.net)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default SummaryPage;

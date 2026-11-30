import React from "react";
import classNames from "classnames";
import { Expense } from "../src/types";
import { format } from "date-fns";
import {
    X,
    Calendar,
    Tag,
    FileText,
    CircleDollarSign,
    HandCoins,
    User as UserIcon,
    Users as UsersIcon,
    type LucideIcon,
    ArrowRight,
    StickyNote,
} from "lucide-react";
import { useAuthState } from "../src/stores/AuthStore";
import { useConfig } from "../src/stores/ConfigStore";
import { DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getExpenseShares } from "@/src/utils/expenseSplits";

interface InfoGroupProps {
    icon: LucideIcon;
    label: string;
    children: React.ReactNode;
}

const InfoGroup: React.FC<InfoGroupProps> = ({
    icon: Icon,
    label,
    children,
}) => (
    <div className="flex gap-4 items-start py-4 border-b border-border last:border-0">
        <div className="mt-1 text-text-muted">
            <Icon size={20} />
        </div>
        <div className="min-w-0 flex-1">
            <p className="block text-xs font-medium text-text-muted mb-1">
                {label}
            </p>
            <div className="text-text-main text-base wrap-anywhere">{children}</div>
        </div>
    </div>
);

interface Props {
    expense: Expense;
    onCancel: () => void;
    onEdit: () => void;
}

const ExpenseDetail: React.FC<Props> = ({ expense, onCancel, onEdit }) => {
    const { user } = useAuthState();
    const currentUser = user;

    if (!currentUser) {
        return null;
    }

    const { sheetConfig: config } = useConfig();
    if (!config) {
        return null;
    }
    const { users } = config;

    const { amount, currency, itemName, category, date, payer, note } =
        expense;

    const shares = getExpenseShares(expense);
    const myCost = shares[currentUser.email] || 0;
    const payerEmail = payer;
    const payerName = expense.payerName || users[payer] || payer;
    const themeColor = "red";

    const renderSplits = () => {
        if (Object.keys(shares).length === 0) {
            return <p>No split details available.</p>;
        }

        const isPayerMe = payerEmail === currentUser.email;

        if (isPayerMe) {
            const othersInvolved = Object.entries(shares)
                .filter(([email]) => email !== currentUser.email)
                .filter(([, cost]) => cost > 0);

            if (othersInvolved.length === 0) {
                return <p>You paid for yourself.</p>;
            }

            return (
                <div className="space-y-2">
                    {othersInvolved.map(([email, cost]) => (
                        <div
                            key={email}
                            className="flex items-center justify-between"
                        >
                            <div className="flex items-center gap-2">
                                <span className="font-semibold">
                                    {users[email] || "Unknown"}
                                </span>
                                <span className="text-sm text-text-muted">
                                    給我
                                </span>
                            </div>
                            <span
                                className={`font-semibold text-${themeColor}-500`}
                            >
                                {`NTD ${cost.toFixed(2)}`}
                            </span>
                        </div>
                    ))}
                </div>
            );
        } else {
            if (myCost > 0) {
                return (
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <span className="font-semibold">我</span>
                            <span className="text-sm text-text-muted">給</span>
                            <span className="font-semibold">{payerName}</span>
                        </div>
                        <span
                            className={`font-semibold text-${themeColor}-500`}
                        >
                            {`NTD ${myCost.toFixed(2)}`}
                        </span>
                    </div>
                );
            } else {
                return <p>You are not involved in this split.</p>;
            }
        }
    };

    return (
        <>
            <div className="min-h-0 overflow-y-auto px-4 pb-4 sm:px-6">
                <div className="px-6 pt-2 pb-6 sm:py-8 text-center">
                    <p className="text-sm text-text-muted">我的花費</p>
                    <p className={`text-4xl font-bold text-accent`}>
                        {`NTD ${myCost.toFixed(2)}`}
                    </p>
                </div>

                <div className="space-y-1">
                    <InfoGroup icon={FileText} label="項目名稱">
                        <span className="font-semibold">
                            {itemName}
                        </span>
                    </InfoGroup>
                    <InfoGroup icon={HandCoins} label="總金額">
                        <span className="font-semibold">
                            {amount.toFixed(2)}
                        </span>
                    </InfoGroup>
                    <InfoGroup icon={CircleDollarSign} label="幣別">
                        <span className="font-semibold">{currency}</span>
                    </InfoGroup>
                    <InfoGroup icon={Tag} label="類別">
                        {category}
                    </InfoGroup>
                    <InfoGroup icon={Calendar} label="日期">
                        {format(new Date(date), "yyyy-MM-dd")}
                    </InfoGroup>
                    <InfoGroup icon={UserIcon} label="付款人">
                        {payerName}
                    </InfoGroup>
                    <InfoGroup icon={UsersIcon} label="分攤細節">
                        {renderSplits()}
                    </InfoGroup>
                    {(note ?? "").trim() !== "" && (
                        <InfoGroup icon={StickyNote} label="備註">
                            <span className="whitespace-pre-wrap">{note}</span>
                        </InfoGroup>
                    )}
                </div>
            </div>
            <DialogFooter className="m-0 shrink-0 flex-row justify-end rounded-none bg-surface px-4 py-3">
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 min-h-[44px] min-w-[44px] px-4"
                    onClick={onCancel}
                >
                    關閉
                </Button>
                <Button
                    type="button"
                    className="h-11 min-h-[44px] min-w-[44px] px-4 text-gray-950 ocean:text-white"
                    onClick={onEdit}
                >
                    編輯
                </Button>
            </DialogFooter>
        </>
    );
};

export default ExpenseDetail;

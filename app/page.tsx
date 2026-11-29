"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { ExpenseList } from "../components/ExpenseList";
import { useExpenses } from "../src/stores/ExpensesStore";
import { useAuthState } from "../src/stores/AuthStore";
import { ExpenseForm } from "../components/ExpenseForm";
import { AddExpenseRequest, Expense } from "../src/types";
import ExpenseDetail from "@/components/ExpenseDetail";
import { api } from "@/services/api";
import { useAddExpense, useEditExpense } from "@/services/dataFetcher";
import { useSelectedSheetId } from "@/src/hooks/useSelectedSheetId";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog";
import {
    getExpenseDialogTitle,
    mapExpenseRecordToFormDraft,
    type ExpenseDialogMode,
    type ExpenseFormDraft,
} from "@/src/utils/expenseEdit";
import logger from "@/src/utils/logger";

function ExpensePage({
    sheetId,
    userEmail,
}: {
    sheetId: string;
    userEmail: string;
}) {
    const { expenses, refreshExpenses, apiState } = useExpenses();
    const showToast = useToast();
    const [expense, setExpense] = useState<Expense | null>(null);
    const [dialogMode, setDialogMode] = useState<ExpenseDialogMode>("add");
    const [editDraft, setEditDraft] = useState<ExpenseFormDraft | null>(null);
    const [isDialogOpen, setIsDialogOpen] = useState<boolean>(false);
    const [currentDate, setCurrentDate] = useState(new Date());
    const [keyboardViewport, setKeyboardViewport] = useState<{
        height: number;
        top: number;
    } | null>(null);
    const addButtonRef = useRef<HTMLButtonElement>(null);
    const submitLock = useRef<"idle" | "saving" | "saved" | "unknown">("idle");
    const editFetchAbortRef = useRef<AbortController | null>(null);
    const editFetchIdRef = useRef(0);
    const {
        mutate: addExpense,
        reset: resetAddExpense,
        isPending: isAddPending,
        isError: isAddError,
        data: addResult,
    } = useAddExpense(sheetId, userEmail);
    const {
        mutate: editExpense,
        reset: resetEditExpense,
        isPending: isEditPending,
        isError: isEditError,
        data: editOutcome,
    } = useEditExpense(sheetId, userEmail);
    const isSaving = isAddPending || isEditPending;
    const addSubmitState = isAddPending
        ? "saving"
        : isAddError
          ? "unknown"
          : addResult ?? "idle";
    const editSubmitState = isEditPending
        ? "saving"
        : isEditError
          ? "unknown"
          : editOutcome?.result ?? "idle";
    const isFormMode = dialogMode === "add" || dialogMode === "edit";
    const isFormOpen = isDialogOpen && isFormMode;

    useEffect(() => {
        return () => {
            editFetchAbortRef.current?.abort();
            editFetchAbortRef.current = null;
            editFetchIdRef.current += 1;
        };
    }, []);

    useEffect(() => {
        const viewport = window.visualViewport;
        if (!isFormOpen || !viewport) return;

        const updateViewport = () => {
            // The mobile keyboard shrinks the visual viewport without resizing the layout viewport.
            const obscuredHeight = document.documentElement.clientHeight - viewport.height;
            const keyboardOpen = viewport.scale === 1 && obscuredHeight > 120;
            setKeyboardViewport((previous) => {
                if (!keyboardOpen) return null;
                const { height, offsetTop: top } = viewport;
                if (previous?.height === height && previous.top === top) return previous;
                return { height, top };
            });
        };

        updateViewport();
        viewport.addEventListener("resize", updateViewport);
        viewport.addEventListener("scroll", updateViewport);
        return () => {
            viewport.removeEventListener("resize", updateViewport);
            viewport.removeEventListener("scroll", updateViewport);
            setKeyboardViewport(null);
        };
    }, [isFormOpen]);

    const cancelPendingEditFetch = () => {
        editFetchAbortRef.current?.abort();
        editFetchAbortRef.current = null;
        editFetchIdRef.current += 1;
    };

    const openExpenseForm = (nextExpense?: Expense) => {
        if (submitLock.current === "saving") return;
        cancelPendingEditFetch();
        submitLock.current = "idle";
        resetAddExpense();
        resetEditExpense();
        setEditDraft(null);
        setExpense(nextExpense ?? null);
        setDialogMode(nextExpense ? "detail" : "add");
        setIsDialogOpen(true);
    };

    const closeExpenseForm = () => {
        if (submitLock.current === "saving") return;
        cancelPendingEditFetch();
        setIsDialogOpen(false);
    };

    const startEditExpense = async () => {
        if (!expense || submitLock.current === "saving") return;
        cancelPendingEditFetch();
        const controller = new AbortController();
        editFetchAbortRef.current = controller;
        const requestId = editFetchIdRef.current;

        submitLock.current = "idle";
        resetEditExpense();
        setEditDraft(null);
        setDialogMode("loading-edit");

        try {
            const record = await api.getExpense(
                sheetId,
                expense.timestamp,
                controller.signal,
            );
            if (
                controller.signal.aborted ||
                editFetchIdRef.current !== requestId
            ) {
                return;
            }
            setEditDraft(mapExpenseRecordToFormDraft(record));
            setDialogMode("edit");
        } catch (error) {
            if (
                controller.signal.aborted ||
                editFetchIdRef.current !== requestId
            ) {
                return;
            }
            logger.error("Could not load expense for editing.", error);
            setDialogMode("detail");
            showToast({
                kind: "error",
                message: "無法載入支出資料，請重試。",
            });
        } finally {
            if (editFetchAbortRef.current === controller) {
                editFetchAbortRef.current = null;
            }
        }
    };

    const cancelEditLoading = () => {
        cancelPendingEditFetch();
        setDialogMode("detail");
    };

    const cancelEditForm = () => {
        if (submitLock.current === "saving") return;
        submitLock.current = "idle";
        resetEditExpense();
        setEditDraft(null);
        setDialogMode("detail");
    };

    const saveExpense = (request: AddExpenseRequest) => {
        if (submitLock.current !== "idle") return;

        submitLock.current = "saving";
        addExpense(request, {
            onSuccess: (result) => {
                if (result === "saved") {
                    setIsDialogOpen(false);
                    showToast({ kind: "success", message: "已新增支出" });
                }
            },
            onSettled: (result) => {
                submitLock.current = result === "rejected" ? "idle" : result ?? "unknown";
            },
        });
    };

    const saveEditedExpense = (payload: AddExpenseRequest) => {
        if (submitLock.current !== "idle" || !expense) return;

        submitLock.current = "saving";
        editExpense(
            { timestamp: expense.timestamp, payload },
            {
                onSuccess: (outcome) => {
                    if (outcome.result === "saved") {
                        setIsDialogOpen(false);
                        showToast({ kind: "success", message: "已更新支出" });
                    }
                },
                onSettled: (outcome) => {
                    const result = outcome?.result;
                    submitLock.current =
                        result === "rejected" ? "idle" : result ?? "unknown";
                },
            },
        );
    };

    const dialogDescription =
        dialogMode === "add"
            ? "填寫下列表單以新增支出。"
            : dialogMode === "detail"
              ? "查看此筆支出的詳細資訊。"
              : dialogMode === "loading-edit"
                ? "正在載入支出資料以進行編輯。"
                : "修改此筆支出的內容與分攤方式。";

    const renderContent = () => {
        if (dialogMode === "add") {
            return (
                <ExpenseForm
                    key="add"
                    mode="add"
                    onCancel={closeExpenseForm}
                    onSave={saveExpense}
                    submitState={addSubmitState}
                    userEmail={userEmail}
                    isDialogOpen={isDialogOpen}
                    selectedDate={currentDate}
                    keyboardOpen={keyboardViewport !== null}
                />
            );
        }

        if (dialogMode === "loading-edit") {
            return (
                <>
                    <div
                        role="status"
                        aria-live="polite"
                        className="flex min-h-40 flex-col items-center justify-center gap-3 py-8 text-text-muted"
                    >
                        <Loader2
                            aria-hidden="true"
                            className="size-6 animate-spin text-primary"
                        />
                        <p className="text-sm font-medium text-text-main">
                            載入支出中…
                        </p>
                    </div>
                    <DialogFooter className="m-0 shrink-0 flex-row justify-end rounded-none bg-surface px-4 py-3">
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 min-h-[44px] min-w-[44px] px-4"
                            onClick={cancelEditLoading}
                        >
                            取消
                        </Button>
                    </DialogFooter>
                </>
            );
        }

        if (dialogMode === "edit" && expense && editDraft) {
            return (
                <ExpenseForm
                    key={`edit-${expense.timestamp}`}
                    mode="edit"
                    initialDraft={editDraft}
                    onCancel={cancelEditForm}
                    onSave={saveEditedExpense}
                    submitState={editSubmitState}
                    userEmail={userEmail}
                    isDialogOpen={isDialogOpen}
                    selectedDate={currentDate}
                    keyboardOpen={keyboardViewport !== null}
                />
            );
        }

        if (!expense) return null;

        return (
            <ExpenseDetail
                expense={expense}
                onCancel={closeExpenseForm}
                onEdit={() => {
                    void startEditExpense();
                }}
            />
        );
    };

    return (
        <div className="animate-in fade-in slide-in-from-right-4 duration-300">
            <ExpenseList
                addButtonRef={addButtonRef}
                expenses={expenses}
                onOpenExpenseForm={openExpenseForm}
                onRefresh={refreshExpenses}
                isRefreshing={apiState.isFetching}
                onCurrentDateChange={setCurrentDate}
            />

            <Dialog
                open={isDialogOpen}
                onOpenChange={(open) => {
                    if (!open) closeExpenseForm();
                }}
            >
                <DialogContent
                    showCloseButton={!isSaving}
                    className={
                        isFormMode
                            ? "sm:max-w-2xl bg-surface max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-clip p-0 transition-none"
                            : "sm:max-w-2xl bg-surface max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-clip p-0"
                    }
                    style={
                        isFormOpen && keyboardViewport
                            ? {
                                  top: keyboardViewport.top + keyboardViewport.height / 2,
                                  maxHeight: keyboardViewport.height - 16,
                              }
                            : undefined
                    }
                    onCloseAutoFocus={(event) => {
                        if (dialogMode === "add") {
                            event.preventDefault();
                            addButtonRef.current?.focus();
                        }
                    }}
                >
                    <DialogHeader className="px-4 py-3 pr-12">
                        <DialogTitle>
                            {getExpenseDialogTitle(dialogMode)}
                        </DialogTitle>
                        <DialogDescription className="hidden">
                            {dialogDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {renderContent()}
                </DialogContent>
            </Dialog>
        </div>
    );
}

export default function MainPage() {
    const { user } = useAuthState();
    const sheetId = useSelectedSheetId();

    if (!user || !sheetId) return null;

    return (
        <ExpensePage
            key={JSON.stringify([sheetId, user.email])}
            sheetId={sheetId}
            userEmail={user.email}
        />
    );
}

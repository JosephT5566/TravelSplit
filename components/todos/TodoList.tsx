"use client";

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
    DndContext,
    DragOverlay,
    defaultDropAnimation,
    defaultDropAnimationSideEffects,
    type DropAnimation,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { isCancelledError } from "@tanstack/react-query";
import { ChevronDown, GripVertical, Pencil } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";
import { useOnlineStatus } from "@/src/hooks/useOnlineStatus";
import { useTodoCategoryOrder } from "@/src/hooks/useTodoCategoryOrder";
import { useTodoView } from "@/src/hooks/useTodoView";
import { useAuthActions } from "@/src/stores/AuthStore";
import type { TodoItem } from "@/src/types";
import {
    appendTodoCategories,
    moveTodoCategory,
    renameInTodoCategoryOrder,
    todoCategoryOrderKey,
} from "@/src/utils/todoCategoryOrder";
import { applyTodoCategoryRename, planTodoCategoryRename } from "@/src/utils/todoCategoryRename";
import {
    getCompletionStats,
    getTodoCategories,
    groupTodosByCategory,
    isForbiddenError,
    normalizeTodoCategory,
    shouldShowTodoRefresh,
    sortTodos,
    type TodoCompletionStats,
} from "@/src/utils/todoList";
import type {
    TodoOutboxPatch,
    TodoOverlayItemStatus,
} from "@/src/utils/todoOutbox";
import {
    advanceSyncAnnouncementState,
    createInitialSyncAnnouncementState,
    deriveSyncStatus,
    type TodoSyncAnnouncementState,
    type TodoSyncStatusResult,
} from "@/src/utils/todoSyncStatus";
import { TodoAddDrawer } from "./TodoAddDrawer";
import { TodoExportButton } from "./TodoExportButton";
import { TodoRefreshButton } from "./TodoRefreshButton";
import { TodoRow, type TodoRowEditUpdates } from "./TodoRow";
import { TodoSyncStatusLine } from "./TodoSyncStatusLine";
import { useTodoCategoryDrag, useTodoCategoryDragGroup } from "./useTodoCategoryDrag";
import {
    TodoEmptyState,
    TodoLoadErrorState,
    TodoLoadingSkeleton,
    TodoOfflineBanner,
    TodoOfflineNoCacheState,
    TodoReadOnlyBanner,
} from "./TodoStates";

const categoryDropAnimation: DropAnimation = {
    duration: 180,
    easing: "ease-out",
    keyframes(args) {
        const [from, to] = defaultDropAnimation.keyframes(args);
        return [{ ...from, scale: "1.025" }, { ...to, scale: "1" }];
    },
    sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } }),
};

function TodoCategoryDragGroup({
    category,
    disabled,
    children,
}: {
    category: string;
    disabled: boolean;
    children: (drag: ReturnType<typeof useTodoCategoryDragGroup>) => React.ReactNode;
}) {
    const drag = useTodoCategoryDragGroup(category, disabled);
    return (
        <div style={drag.style} className="border-t border-border first:border-t-0 motion-reduce:[transition:none]!">
            {children(drag)}
        </div>
    );
}

export type ReadOnlyTopActionContext = {
    items: TodoItem[];
    isOnline: boolean;
};

export interface TodoListProps {
    sheetId: string;
    ownerEmail: string;
    canEdit: boolean;
    ownerName?: string;
    headerActions?: React.ReactNode;
    memberBar?: React.ReactNode;
    readOnlyTopAction?:
        | React.ReactNode
        | ((context: ReadOnlyTopActionContext) => React.ReactNode);
    onBackToMine?: () => void;
}

type ActiveRowAction = {
    id: string;
    mode: "edit" | "delete";
} | null;

type PendingFocus =
    | {
          target: "text" | "delete";
          id: string;
          expectedCategory?: string;
          waitUntilAbsentId?: string;
      }
    | { target: "add"; waitUntilAbsentId?: string }
    | null;

interface TodoListCardProps {
    canEdit: boolean;
    ownerName?: string;
    isOnline: boolean;
    offlineBannerId: string;
    hasData: boolean;
    sortedTodos: TodoItem[];
    statusById: Readonly<Record<string, TodoOverlayItemStatus>>;
    errorById: Readonly<Record<string, string>>;
    stats: TodoCompletionStats;
    isOfflineNoCache: boolean;
    isInitialLoading: boolean;
    isError: boolean;
    error: unknown;
    isFetching: boolean;
    onRetry: () => void;
    onCreate: (text: string, category?: string, checked?: boolean, link?: string) => Promise<unknown>;
    onRename: (from: string, to: string, ids: readonly string[]) => Promise<number>;
    categoryOrder: readonly string[];
    saveCategoryOrder: (order: string[]) => void;
    onUpdate: (id: string, patch: TodoOutboxPatch) => Promise<unknown>;
    onRemove: (id: string) => Promise<unknown>;
    onRetryItem: (id: string) => void;
    onDiscardItem: (id: string) => void;
    readOnlyTopAction?:
        | React.ReactNode
        | ((context: ReadOnlyTopActionContext) => React.ReactNode);
    onBackToMine?: () => void;
}

function TodoListCard({
    canEdit,
    ownerName,
    isOnline,
    offlineBannerId,
    hasData,
    sortedTodos,
    statusById,
    errorById,
    stats,
    isOfflineNoCache,
    isInitialLoading,
    isError,
    error,
    isFetching,
    onRetry,
    onCreate,
    onRename,
    categoryOrder,
    saveCategoryOrder,
    onUpdate,
    onRemove,
    onRetryItem,
    onDiscardItem,
    readOnlyTopAction,
    onBackToMine,
}: TodoListCardProps) {
    const showToast = useToast();
    const groupIdPrefix = useId();

    const [activeRowAction, setActiveRowAction] =
        useState<ActiveRowAction>(null);
    const [pendingFocus, setPendingFocus] = useState<PendingFocus>(null);
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
        () => new Set(),
    );

    const [openGroup, setOpenGroup] = useState<string | null>(null);
    const [draggedCategory, setDraggedCategory] = useState<string | null>(null);

    const activeRowActionRef = useRef<ActiveRowAction>(null);
    const addButtonRef = useRef<HTMLButtonElement>(null);
    const textButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    const deleteButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

    const groups = useMemo(
        () => groupTodosByCategory(sortedTodos, categoryOrder),
        [sortedTodos, categoryOrder],
    );
    const isGroupCollapsed = useCallback(
        (key: string) => canEdit ? draggedCategory !== null || openGroup !== key : collapsedGroups.has(key),
        [canEdit, collapsedGroups, draggedCategory, openGroup],
    );
    const showGroupHeaders = groups.some((group) => group.showHeader);
    const existingCategories = useMemo(
        () => {
            if (!canEdit) return [];
            const names = new Set(getTodoCategories(sortedTodos));
            return groups.map((group) => group.key).filter((name) => names.has(name));
        },
        [canEdit, groups, sortedTodos],
    );

    const updateActiveRowAction = useCallback(
        (
            next:
                | ActiveRowAction
                | ((current: ActiveRowAction) => ActiveRowAction),
        ) => {
            const value =
                typeof next === "function"
                    ? next(activeRowActionRef.current)
                    : next;
            activeRowActionRef.current = value;
            setActiveRowAction(value);
        },
        [],
    );

    // True when keyboard focus can safely be restored for a settled action:
    // the user has not moved on to a different row in the meantime.
    const canRestoreFocusFor = (id: string) =>
        activeRowActionRef.current === null ||
        activeRowActionRef.current.id === id;

    useEffect(() => {
        if (!pendingFocus) return;

        if (
            pendingFocus.waitUntilAbsentId &&
            sortedTodos.some((item) => item.id === pendingFocus.waitUntilAbsentId)
        ) {
            return;
        }

        if (
            pendingFocus.target !== "add" &&
            pendingFocus.expectedCategory !== undefined
        ) {
            const focusedItem = sortedTodos.find(
                (item) => item.id === pendingFocus.id,
            );
            if (
                !focusedItem ||
                normalizeTodoCategory(focusedItem.category) !==
                    pendingFocus.expectedCategory
            ) {
                return;
            }
        }

        const target =
            pendingFocus.target === "add"
                ? null
                : pendingFocus.target === "text"
                  ? textButtonRefs.current.get(pendingFocus.id)
                  : deleteButtonRefs.current.get(pendingFocus.id);
        if (pendingFocus.target !== "add" && !target) {
            return;
        }
        const focusTarget = target ?? addButtonRef.current;
        focusTarget?.focus();
        if (target) {
            target.scrollIntoView({ block: "nearest" });
        }
        setPendingFocus(null);
    }, [pendingFocus, sortedTodos, isGroupCollapsed, showGroupHeaders]);

    const setTextButtonRef = useCallback(
        (id: string, node: HTMLButtonElement | null) => {
            if (node) {
                textButtonRefs.current.set(id, node);
            } else {
                textButtonRefs.current.delete(id);
            }
        },
        [],
    );

    const setDeleteButtonRef = useCallback(
        (id: string, node: HTMLButtonElement | null) => {
            if (node) {
                deleteButtonRefs.current.set(id, node);
            } else {
                deleteButtonRefs.current.delete(id);
            }
        },
        [],
    );

    const expandGroup = useCallback((groupKey: string) => {
        setOpenGroup(groupKey);
    }, []);

    const handleToggleGroup = useCallback(
        (groupKey: string) => {
            if (canEdit) {
                updateActiveRowAction(null);
                setOpenGroup((current) => current === groupKey ? null : groupKey);
                return;
            }
            setCollapsedGroups((current) => {
                const next = new Set(current);
                if (next.has(groupKey)) {
                    next.delete(groupKey);
                } else {
                    next.add(groupKey);
                }
                return next;
            });
        },
        [canEdit, updateActiveRowAction],
    );

    useEffect(() => {
        setCollapsedGroups((current) => {
            if (!showGroupHeaders) {
                return current.size === 0 ? current : new Set();
            }
            const validKeys = new Set(groups.map((group) => group.key));
            let changed = false;
            const next = new Set<string>();
            for (const key of current) {
                if (validKeys.has(key)) {
                    next.add(key);
                } else {
                    changed = true;
                }
            }
            return changed ? next : current;
        });
    }, [groups, showGroupHeaders]);

    const [rename, setRename] = useState<{ from: string; draft: string; error?: string } | null>(null);
    const [renaming, setRenaming] = useState(false);
    const namedKeys = groups.map((group) => group.key).filter(Boolean);
    const fullOrder = appendTodoCategories(categoryOrder, namedKeys);
    const collapseForReorder = () => {
        setOpenGroup(null);
        updateActiveRowAction(null);
        setPendingFocus(null);
    };
    const moveCategory = (from: string, to: string) => {
        collapseForReorder();
        saveCategoryOrder(moveTodoCategory(fullOrder, from, to, namedKeys));
    };
    const dragStartTopRef = useRef<number | null>(null);
    const drag = useTodoCategoryDrag(moveCategory, (category) => {
        const node = document.querySelector<HTMLElement>(`[data-todo-category="${CSS.escape(category)}"]`);
        dragStartTopRef.current = node?.getBoundingClientRect().top ?? null;
        collapseForReorder();
        setDraggedCategory(category);
    }, () => {
        dragStartTopRef.current = null;
        setOpenGroup(null);
        setDraggedCategory(null);
    });
    const collapseOffsetY = drag.collapseOffsetY;
    useLayoutEffect(() => {
        if (!draggedCategory || dragStartTopRef.current == null) {
            collapseOffsetY.current = 0;
            return;
        }
        const node = document.querySelector<HTMLElement>(`[data-todo-category="${CSS.escape(draggedCategory)}"]`);
        const afterTop = node?.getBoundingClientRect().top;
        collapseOffsetY.current = afterTop == null ? 0 : dragStartTopRef.current - afterTop;
    }, [collapseOffsetY, draggedCategory, groups, openGroup]);
    const overlayGroup = groups.find((group) => group.key === draggedCategory);
    const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

    useEffect(() => {
        if (rename && !renaming && !groups.some((group) => group.key === rename.from)) {
            setRename(null);
        }
    }, [groups, rename, renaming]);

    const submitRename = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!rename || renaming) return;
        const { from, draft } = rename;
        const plan = planTodoCategoryRename(from, draft, sortedTodos, namedKeys);
        if (plan.kind === "invalid") {
            setRename({ ...rename, error: "請輸入 1 至 30 字，且不可使用「未分類」" });
            return;
        }
        if (plan.kind === "unchanged") {
            setRename(null);
            return;
        }
        const ids = groups.find((group) => group.key === from)?.items.map((item) => item.id) ?? [];
        setRenaming(true);
        try {
            const count = await applyTodoCategoryRename(
                plan,
                (message) => window.confirm(message),
                () => onRename(from, plan.to, ids),
            );
            if (count === null) return;
            if (count) {
                saveCategoryOrder(renameInTodoCategoryOrder(fullOrder, from, plan.to, plan.targetCount > 0));
                expandGroup(plan.to);
                showToast({ kind: "success", message: `已將 ${count} 項從「${from}」改為「${plan.to}」` });
            }
            setRename(null);
        } catch {
            showToast({ kind: "error", message: "無法重新命名分類，請再試一次" });
        } finally {
            setRenaming(false);
        }
    };

    const handleAdd = useCallback(
        async (text: string, category: string, link: string): Promise<boolean> => {
            if (!canEdit) return false;
            const normalizedCategory = normalizeTodoCategory(category);
            if (!normalizedCategory) return false;
            await onCreate(text, normalizedCategory, false, link);
            expandGroup(normalizedCategory);
            showToast({ kind: "success", message: "已新增待辦" });
            return true;
        },
        [canEdit, expandGroup, onCreate, showToast],
    );

    const handleToggleCheck = useCallback(
        (item: TodoItem) => {
            if (!canEdit) {
                return;
            }
            void onUpdate(item.id, { checked: !item.checked });
        },
        [canEdit, onUpdate],
    );

    const handleStartEdit = useCallback(
        (item: TodoItem) => {
            if (!canEdit) {
                return;
            }
            updateActiveRowAction({ id: item.id, mode: "edit" });
        },
        [canEdit, updateActiveRowAction],
    );

    const handleCancelEdit = useCallback(
        (id: string) => {
            updateActiveRowAction((current) =>
                current?.id === id && current.mode === "edit" ? null : current,
            );
            setPendingFocus({ target: "text", id });
        },
        [updateActiveRowAction],
    );

    const handleSaveEdit = useCallback(
        async (
            id: string,
            updates: TodoRowEditUpdates,
        ): Promise<string | null> => {
            if (!canEdit) {
                return null;
            }
            await onUpdate(id, updates);
            const item = sortedTodos.find((candidate) => candidate.id === id);
            const savedCategory = normalizeTodoCategory(updates.category ?? item?.category);
            expandGroup(savedCategory);
            const restoreFocus = canRestoreFocusFor(id);
            updateActiveRowAction((current) =>
                current?.id === id && current.mode === "edit" ? null : current,
            );
            if (restoreFocus) {
                setPendingFocus({
                    target: "text",
                    id,
                    expectedCategory: savedCategory,
                });
            }
            return null;
        },
        [canEdit, expandGroup, onUpdate, sortedTodos, updateActiveRowAction],
    );

    const handleStartDelete = useCallback(
        (item: TodoItem) => {
            if (!canEdit) {
                return;
            }
            updateActiveRowAction({ id: item.id, mode: "delete" });
        },
        [canEdit, updateActiveRowAction],
    );

    const handleCancelDelete = useCallback(
        (id: string) => {
            updateActiveRowAction((current) =>
                current?.id === id && current.mode === "delete"
                    ? null
                    : current,
            );
            setPendingFocus({ target: "delete", id });
        },
        [updateActiveRowAction],
    );

    const handleConfirmDelete = useCallback(
        async (item: TodoItem) => {
            if (!canEdit) {
                return;
            }
            const visibleItems = groups.flatMap((group) =>
                showGroupHeaders && isGroupCollapsed(group.key)
                    ? []
                    : group.items,
            );
            const currentIndex = visibleItems.findIndex(
                (candidate) => candidate.id === item.id,
            );
            const nextItem =
                currentIndex >= 0 ? visibleItems[currentIndex + 1] : undefined;
            const prevItem =
                currentIndex > 0 ? visibleItems[currentIndex - 1] : undefined;

            const focusAfterRowGone = (): Exclude<PendingFocus, null> =>
                nextItem
                    ? { target: "text", id: nextItem.id }
                    : prevItem
                      ? { target: "text", id: prevItem.id }
                      : { target: "add" };

            await onRemove(item.id);
            const restoreFocus = canRestoreFocusFor(item.id);
            updateActiveRowAction((current) =>
                current?.id === item.id ? null : current,
            );
            showToast({ kind: "success", message: "已刪除待辦" });
            if (restoreFocus) {
                setPendingFocus({
                    ...focusAfterRowGone(),
                    waitUntilAbsentId: item.id,
                });
            }
        },
        [
            canEdit,
            isGroupCollapsed,
            groups,
            onRemove,
            showGroupHeaders,
            showToast,
            updateActiveRowAction,
        ],
    );

    const renderedReadOnlyTopAction =
        !canEdit && hasData && sortedTodos.length > 0 && readOnlyTopAction
            ? typeof readOnlyTopAction === "function"
                ? readOnlyTopAction({ items: sortedTodos, isOnline })
                : readOnlyTopAction
            : null;

    const renderTodoRow = (item: TodoItem) => {
        const mode =
            activeRowAction?.id === item.id ? activeRowAction.mode : "normal";

        return (
            <TodoRow
                key={item.id}
                item={item}
                canEdit={canEdit}
                mode={mode}
                syncStatus={canEdit ? statusById[item.id] : undefined}
                syncError={canEdit ? errorById[item.id] : undefined}
                existingCategories={existingCategories}
                setTextButtonRef={setTextButtonRef}
                setDeleteButtonRef={setDeleteButtonRef}
                onToggleCheck={handleToggleCheck}
                onStartEdit={handleStartEdit}
                onCancelEdit={handleCancelEdit}
                onSaveEdit={handleSaveEdit}
                onStartDelete={handleStartDelete}
                onCancelDelete={handleCancelDelete}
                onConfirmDelete={handleConfirmDelete}
                onRetrySync={canEdit ? onRetryItem : undefined}
                onDiscardSync={canEdit ? onDiscardItem : undefined}
            />
        );
    };

    return (
        <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {hasData && stats.total > 0 && (
                <div
                    role="progressbar"
                    aria-label="待辦完成進度"
                    aria-valuenow={stats.completed}
                    aria-valuemin={0}
                    aria-valuemax={stats.total}
                    className="h-1 w-full bg-border/60"
                >
                    <div
                        className="h-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
                        style={{ width: `${stats.percent}%` }}
                    />
                </div>
            )}

            {hasData ? (
                <>
                    {renderedReadOnlyTopAction}

                    {sortedTodos.length === 0 ? (
                        <TodoEmptyState
                            ownerName={ownerName}
                            readOnly={!canEdit}
                        />
                    ) : (
                        <>
                            {showGroupHeaders ? (
                                <DndContext {...drag}>
                                    <SortableContext items={canEdit ? namedKeys : []} strategy={verticalListSortingStrategy}>
                                        {groups.map((group, groupIndex) => {
                                            const isCollapsed = isGroupCollapsed(
                                                group.key,
                                            );
                                            const panelId = `${groupIdPrefix}-group-${groupIndex}`;
                                            const isGroupDone =
                                                group.total > 0 &&
                                                group.completed === group.total;

                                            return (
                                                <TodoCategoryDragGroup
                                                    key={
                                                        group.isUncategorized
                                                            ? "uncategorized"
                                                            : `category:${group.key}`
                                                    }
                                                    category={group.key}
                                                    disabled={!canEdit || group.isUncategorized || namedKeys.length < 2 || Boolean(rename)}
                                                >
                                                    {(drag) => (
                                                        <>
                                                            <div
                                                                ref={drag.setGroupRef}
                                                                data-todo-category={group.key}
                                                                className={cn(
                                                                    "flex items-start bg-background/75",
                                                                    drag.isDragging && "bg-primary/10 ring-1 ring-inset ring-primary/50 [&>*]:opacity-0",
                                                                    drag.isDropTarget && "ring-2 ring-inset ring-primary",
                                                                )}
                                                            >
                                                                <h3 className="m-0 min-w-0 flex-1">
                                                                    <button
                                                                        type="button"
                                                                        aria-expanded={
                                                                            !isCollapsed
                                                                        }
                                                                        aria-controls={panelId}
                                                                        onClick={() =>
                                                                            !drag.dragInProgress && handleToggleGroup(
                                                                                group.key,
                                                                            )
                                                                        }
                                                                        className={cn(
                                                                            "flex min-h-11 w-full items-center justify-between gap-2 bg-background/75 px-3.5 py-2 text-left transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary motion-reduce:transition-none",
                                                                            !isCollapsed &&
                                                                                "border-b border-border/75",
                                                                        )}
                                                                    >
                                                                        <span className="flex min-w-0 flex-1 items-center gap-2">
                                                                            <ChevronDown
                                                                                aria-hidden="true"
                                                                                className={cn(
                                                                                    "size-4 shrink-0 text-text-main/62 transition-transform duration-150 forest:text-text-main/72 ocean:text-text-main/68 motion-reduce:transition-none",
                                                                                    isCollapsed &&
                                                                                        "-rotate-90",
                                                                                )}
                                                                            />
                                                                            <span
                                                                                className={cn(
                                                                                    "min-w-0 wrap-anywhere text-[13px] leading-[18px]",
                                                                                    group.isUncategorized
                                                                                        ? "font-semibold text-text-main/62 forest:text-text-main/72 ocean:text-text-main/68"
                                                                                        : "font-bold text-text-main",
                                                                                )}
                                                                            >
                                                                                {group.label}
                                                                            </span>
                                                                        </span>
                                                                        <span
                                                                            className={cn(
                                                                                "shrink-0 text-xs font-semibold tabular-nums",
                                                                                isGroupDone
                                                                                    ? "text-primary"
                                                                                    : "text-text-main/62 forest:text-text-main/72 ocean:text-text-main/68",
                                                                            )}
                                                                        >
                                                                            {group.completed}/
                                                                            {group.total}
                                                                        </span>
                                                                    </button>
                                                                </h3>
                                                                {canEdit && !group.isUncategorized && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            aria-label={`重新命名「${group.label}」`}
                                                                            disabled={renaming || drag.dragInProgress}
                                                                            onClick={() => setRename({ from: group.key, draft: group.label })}
                                                                            className="grid size-11 shrink-0 place-items-center rounded-lg text-text-main hover:bg-background focus-visible:outline-2 focus-visible:outline-primary"
                                                                        >
                                                                            <Pencil aria-hidden="true" className="size-4" />
                                                                        </button>
                                                                        {namedKeys.length > 1 && (
                                                                            <button
                                                                                type="button"
                                                                                aria-label={`長按拖曳「${group.label}」，或用方向鍵移動`}
                                                                                disabled={Boolean(rename)}
                                                                                className="grid size-11 shrink-0 touch-none select-none place-items-center rounded-lg text-text-main hover:bg-background focus-visible:outline-2 focus-visible:outline-primary [-webkit-touch-callout:none]"
                                                                                ref={drag.setHandleRef}
                                                                                {...drag.listeners}
                                                                                onContextMenu={(event) => event.preventDefault()}
                                                                                onKeyDown={(event) => {
                                                                                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                                                                                    event.preventDefault();
                                                                                    const index = namedKeys.indexOf(group.key);
                                                                                    const to = namedKeys[index + (event.key === "ArrowUp" ? -1 : 1)];
                                                                                    if (to && !drag.dragInProgress) moveCategory(group.key, to);
                                                                                }}
                                                                            >
                                                                                <GripVertical aria-hidden="true" className="size-4" />
                                                                            </button>
                                                                        )}
                                                                    </>
                                                                )}
                                                            </div>
                                                            {canEdit && rename?.from === group.key && (
                                                                <form onSubmit={submitRename} className="px-3 py-2">
                                                                    <div className="flex flex-wrap items-center gap-2">
                                                                        <input
                                                                            autoFocus
                                                                            aria-label="新分類名稱"
                                                                            aria-invalid={Boolean(rename.error)}
                                                                            value={rename.draft}
                                                                            disabled={renaming}
                                                                            onChange={(event) => setRename({ from: group.key, draft: event.target.value })}
                                                                            onKeyDown={(event) => {
                                                                                if (event.key === "Escape" && !event.nativeEvent.isComposing && !renaming) setRename(null);
                                                                            }}
                                                                            className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-base focus-visible:outline-2 focus-visible:outline-primary"
                                                                        />
                                                                        <button type="submit" disabled={renaming} className="min-h-11 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground">儲存</button>
                                                                        <button type="button" disabled={renaming} onClick={() => setRename(null)} className="min-h-11 rounded-lg border border-border px-3 text-sm">取消</button>
                                                                    </div>
                                                                    {rename.error && <p role="alert" className="mt-1 text-xs text-red-700 forest:text-red-200">{rename.error}</p>}
                                                                </form>
                                                            )}

                                                            <ul
                                                                id={panelId}
                                                                hidden={isCollapsed}
                                                                className="divide-y divide-border/75"
                                                            >
                                                                {group.items.map(
                                                                    renderTodoRow,
                                                                )}
                                                            </ul>
                                                        </>
                                                    )}
                                                </TodoCategoryDragGroup>
                                            );
                                        })}
                                    </SortableContext>
                                    {canEdit && typeof document !== "undefined" && createPortal(
                                        <DragOverlay className="pointer-events-none motion-safe:scale-[1.025]" zIndex={35} dropAnimation={reduceMotion ? null : categoryDropAnimation}>
                                            {overlayGroup && (
                                                <div aria-hidden="true" className="flex min-h-11 items-start rounded-lg border border-primary/45 bg-surface text-text-main shadow-lg">
                                                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3.5 py-2.5">
                                                        <div className="flex min-w-0 items-center gap-2">
                                                            <ChevronDown className="size-4 shrink-0 -rotate-90" />
                                                            <span className="wrap-anywhere text-[13px] leading-[18px] font-bold">{overlayGroup.label}</span>
                                                        </div>
                                                        <span className="shrink-0 text-xs font-semibold tabular-nums">{overlayGroup.completed}/{overlayGroup.total}</span>
                                                    </div>
                                                    <span className="grid size-11 shrink-0 place-items-center"><Pencil className="size-4" /></span>
                                                    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary/15 motion-safe:animate-[todo-grip-pulse_300ms_ease-out_1]">
                                                        <GripVertical className="size-4" />
                                                    </span>
                                                </div>
                                            )}
                                        </DragOverlay>,
                                        document.body,
                                    )}
                                </DndContext>
                            ) : (
                                <ul className="divide-y divide-border/75">
                                    {sortedTodos.map(renderTodoRow)}
                                </ul>
                            )}

                            {canEdit && (
                                <p className="flex items-center gap-1.5 border-t border-border/60 bg-background/40 px-4 py-2 text-[11px] text-text-main/55 forest:text-text-main/68 ocean:text-text-main/65">
                                    <Pencil
                                        aria-hidden="true"
                                        className="size-3 shrink-0"
                                    />
                                    <span>
                                        {showGroupHeaders
                                            ? "點項目文字即可編輯內容與分類"
                                            : "點項目文字即可編輯"}
                                    </span>
                                </p>
                            )}
                        </>
                    )}
                </>
            ) : isOfflineNoCache ? (
                <TodoOfflineNoCacheState
                    ownerName={ownerName}
                    readOnly={!canEdit}
                />
            ) : isInitialLoading ? (
                <TodoLoadingSkeleton
                    readOnly={!canEdit}
                    ownerName={ownerName}
                />
            ) : isError ? (
                <TodoLoadErrorState
                    error={error}
                    isOnline={isOnline}
                    isRetrying={isFetching}
                    offlineBannerId={offlineBannerId}
                    ownerName={ownerName}
                    readOnly={!canEdit}
                    onBackToMine={onBackToMine}
                    onRetry={onRetry}
                />
            ) : null}
            {canEdit && hasData && (
                <TodoAddDrawer
                    triggerRef={addButtonRef}
                    dragging={draggedCategory !== null}
                    existingCategories={existingCategories}
                    onAdd={handleAdd}
                />
            )}
        </div>
    );
}

const IDLE_SYNC_STATUS: TodoSyncStatusResult = {
    kind: "idle",
    tone: "ok",
    text: "",
    action: null,
};

type VisibleDroppedNotice = {
    scopeKey: string;
    text: string;
};

export function TodoList({
    sheetId,
    ownerEmail,
    canEdit,
    ownerName,
    headerActions,
    memberBar,
    readOnlyTopAction,
    onBackToMine,
}: TodoListProps) {
    const isOnline = useOnlineStatus();
    const { reauthenticate } = useAuthActions();
    const offlineBannerId = useId();
    const statusLineId = useId();
    const scopeKey = JSON.stringify([sheetId, ownerEmail, canEdit]);

    const todoView = useTodoView(sheetId, ownerEmail, { readOnly: !canEdit });

    const sortedTodos = useMemo(
        () => (todoView.items ? sortTodos(todoView.items) : []),
        [todoView.items],
    );

    const defaultCategories = useMemo(
        () => canEdit ? groupTodosByCategory(sortedTodos).map((group) => group.key).filter(Boolean) : [],
        [canEdit, sortedTodos],
    );
    const { order: categoryOrder, save: saveCategoryOrder } = useTodoCategoryOrder(
        canEdit ? todoCategoryOrderKey(sheetId, ownerEmail) : null,
        defaultCategories,
    );

    const hasData = todoView.items !== undefined;
    const stats = useMemo(
        () => getCompletionStats(sortedTodos),
        [sortedTodos],
    );

    const isOfflineNoCache =
        !hasData &&
        todoView.status === "pending" &&
        (todoView.fetchStatus === "paused" || !isOnline);
    const isInitialLoading =
        !hasData &&
        todoView.status === "pending" &&
        todoView.fetchStatus !== "paused" &&
        isOnline;
    const showReadOnlyBanner =
        !canEdit &&
        Boolean(ownerName) &&
        !(todoView.isError && isForbiddenError(todoView.error));

    const isSyncReady = !canEdit || todoView.sync.hydrated;
    const isRefreshing = hasData && todoView.isFetching;

    const [countdownTick, setCountdownTick] = useState(0);

    const syncStatus = useMemo(() => {
        // Re-evaluate once per second while a backoff countdown is visible.
        void countdownTick;
        if (!isSyncReady) {
            return IDLE_SYNC_STATUS;
        }
        return deriveSyncStatus({
            entries: todoView.sync.entries,
            isOnline,
            isFlushing: todoView.sync.inflight,
            isRefreshing,
            authExpired: todoView.sync.authExpired,
            lastSavedAt: todoView.sync.lastSavedAt,
            lastRefreshedAt: todoView.dataUpdatedAt,
            idbUnavailable: !todoView.sync.persistent,
            readOnly: !canEdit,
        });
    }, [
        canEdit,
        countdownTick,
        isOnline,
        isRefreshing,
        isSyncReady,
        todoView.dataUpdatedAt,
        todoView.sync.authExpired,
        todoView.sync.entries,
        todoView.sync.inflight,
        todoView.sync.lastSavedAt,
        todoView.sync.persistent,
    ]);

    const isShowingBackoffCountdown = syncStatus.retryInSeconds !== undefined;

    useEffect(() => {
        if (!isShowingBackoffCountdown || todoView.sync.nextRetryAt === null) {
            return;
        }
        const targetAt = todoView.sync.nextRetryAt;
        const intervalId = window.setInterval(() => {
            setCountdownTick((tick) => tick + 1);
            if (Date.now() >= targetAt) {
                window.clearInterval(intervalId);
            }
        }, 1000);
        return () => {
            window.clearInterval(intervalId);
        };
    }, [isShowingBackoffCountdown, todoView.sync.nextRetryAt]);

    const [visibleDroppedNotice, setVisibleDroppedNotice] =
        useState<VisibleDroppedNotice | null>(null);

    useEffect(() => {
        if (
            !canEdit ||
            todoView.sync.droppedCount <= 0 ||
            !todoView.sync.droppedNotice
        ) {
            return;
        }
        setVisibleDroppedNotice({
            scopeKey,
            text: todoView.sync.droppedNotice,
        });
        void todoView.dismissDropped();
    }, [
        canEdit,
        scopeKey,
        todoView.dismissDropped,
        todoView.sync.droppedCount,
        todoView.sync.droppedNotice,
    ]);

    const activeDroppedNotice =
        canEdit &&
        visibleDroppedNotice &&
        visibleDroppedNotice.scopeKey === scopeKey
            ? visibleDroppedNotice.text
            : null;

    const handleDismissDropped = useCallback(() => {
        setVisibleDroppedNotice(null);
    }, []);

    const announcementScopeRef = useRef(scopeKey);
    const announcementRef = useRef<TodoSyncAnnouncementState>(
        createInitialSyncAnnouncementState({
            initiallyIdle: !hasData,
            isOnline,
        }),
    );
    const [liveAnnouncements, setLiveAnnouncements] = useState({
        politeText: "",
        alertText: "",
    });

    useEffect(() => {
        if (announcementScopeRef.current !== scopeKey) {
            announcementScopeRef.current = scopeKey;
            announcementRef.current = createInitialSyncAnnouncementState({
                initiallyIdle: !hasData,
                isOnline,
            });
            setLiveAnnouncements({ politeText: "", alertText: "" });
        }
        if (!isSyncReady) {
            return;
        }
        const next = advanceSyncAnnouncementState(announcementRef.current, {
            status: syncStatus,
            isOnline,
            readOnly: !canEdit,
            lastSavedAt: todoView.sync.lastSavedAt,
            lastRefreshedAt: todoView.dataUpdatedAt,
            droppedNotice: activeDroppedNotice,
        });
        announcementRef.current = next;
        setLiveAnnouncements((current) =>
            current.politeText === next.politeText &&
            current.alertText === next.alertText
                ? current
                : {
                      politeText: next.politeText,
                      alertText: next.alertText,
                  },
        );
    }, [
        activeDroppedNotice,
        canEdit,
        hasData,
        isOnline,
        isSyncReady,
        scopeKey,
        syncStatus,
        todoView.dataUpdatedAt,
        todoView.sync.lastSavedAt,
    ]);

    const handleSyncNow = useCallback(() => {
        void todoView.flushNow();
    }, [todoView.flushNow]);

    const handleRetryAll = useCallback(() => {
        void todoView.retry();
    }, [todoView.retry]);

    const handleRetryItem = useCallback(
        (id: string) => {
            void todoView.retry(id);
        },
        [todoView.retry],
    );

    const handleDiscardItem = useCallback(
        (id: string) => {
            void todoView.discard(id);
        },
        [todoView.discard],
    );

    const handleSignIn = useCallback(() => {
        reauthenticate();
    }, [reauthenticate]);

    const showToast = useToast();
    const [isManualRefreshing, setIsManualRefreshing] = useState(false);
    const manualRefreshInFlightRef = useRef(false);
    const { flushNow, refetch } = todoView;

    // Refetches only the viewed list's own query key. Own list: send pending
    // local edits first so the refetched base data includes them.
    const handleRefresh = useCallback(async () => {
        if (!isOnline || manualRefreshInFlightRef.current) {
            return;
        }
        manualRefreshInFlightRef.current = true;
        setIsManualRefreshing(true);
        try {
            if (canEdit) {
                await flushNow().catch(() => undefined);
            }
            const result = await refetch();
            if (result.isError && !isCancelledError(result.error)) {
                showToast({
                    kind: "error",
                    message: "無法更新待辦清單，請再試一次",
                });
            }
        } catch (error) {
            if (!isCancelledError(error)) {
                showToast({
                    kind: "error",
                    message: "無法更新待辦清單，請再試一次",
                });
            }
        } finally {
            manualRefreshInFlightRef.current = false;
            setIsManualRefreshing(false);
        }
    }, [canEdit, flushNow, isOnline, refetch, showToast]);

    const showRefreshButton = shouldShowTodoRefresh({
        hasData,
        isError: todoView.isError,
        error: todoView.error,
        isOfflineNoCache,
        isInitialLoading,
    });

    return (
        <section
            aria-labelledby="todos-heading"
            className={cn("flex min-w-0 flex-col gap-2.5", canEdit && hasData && "pb-20")}
        >
            <div className="flex items-center justify-between gap-2 min-[360px]:gap-3">
                <div className="min-w-0 flex-1">
                    <h2
                        id="todos-heading"
                        className="text-xl font-bold text-text-main"
                    >
                        待辦清單
                    </h2>
                    {hasData && (
                        <p className="mt-0.5 text-xs font-medium tabular-nums text-text-main/62 forest:text-text-main/72 ocean:text-text-main/68">
                            已完成 {stats.completed} / 全部 {stats.total}
                        </p>
                    )}
                </div>

                <div
                    data-slot="todo-header-actions"
                    className="relative z-10 flex min-h-7 shrink-0 items-center gap-1.5"
                >
                    {showRefreshButton && (
                        <TodoRefreshButton
                            isRefreshing={
                                isManualRefreshing || todoView.isFetching
                            }
                            isOnline={isOnline}
                            offlineNoticeId={
                                canEdit ? statusLineId : offlineBannerId
                            }
                            onRefresh={() => {
                                void handleRefresh();
                            }}
                        />
                    )}
                    {hasData && sortedTodos.length > 0 && (
                        <TodoExportButton
                            key={JSON.stringify([sheetId, ownerEmail])}
                            items={sortedTodos}
                            categoryOrder={categoryOrder}
                            ownerDisplayName={ownerName?.trim() || "我"}
                        />
                    )}
                    {headerActions}
                </div>
            </div>

            <TodoSyncStatusLine
                id={statusLineId}
                status={syncStatus}
                droppedNotice={activeDroppedNotice}
                politeAnnouncement={liveAnnouncements.politeText}
                alertAnnouncement={liveAnnouncements.alertText}
                onSyncNow={canEdit ? handleSyncNow : undefined}
                onRetryAll={canEdit ? handleRetryAll : undefined}
                onSignIn={canEdit ? handleSignIn : undefined}
                onDismissDropped={canEdit ? handleDismissDropped : undefined}
            />

            {memberBar}

            {showReadOnlyBanner && ownerName && (
                <TodoReadOnlyBanner
                    ownerName={ownerName}
                    onBackToMine={onBackToMine}
                />
            )}

            {!canEdit && !isOnline && (
                <TodoOfflineBanner id={offlineBannerId} readOnly />
            )}

            <TodoListCard
                key={scopeKey}
                canEdit={canEdit}
                ownerName={ownerName}
                isOnline={isOnline}
                offlineBannerId={canEdit ? statusLineId : offlineBannerId}
                hasData={hasData}
                sortedTodos={sortedTodos}
                statusById={todoView.statusById}
                errorById={todoView.errorById}
                stats={stats}
                isOfflineNoCache={isOfflineNoCache}
                isInitialLoading={isInitialLoading}
                isError={todoView.isError}
                error={todoView.error}
                isFetching={todoView.isFetching}
                onCreate={todoView.create}
                onRename={todoView.renameCategory}
                categoryOrder={categoryOrder}
                saveCategoryOrder={saveCategoryOrder}
                onUpdate={todoView.update}
                onRemove={todoView.remove}
                onRetryItem={handleRetryItem}
                onDiscardItem={handleDiscardItem}
                readOnlyTopAction={readOnlyTopAction}
                onBackToMine={onBackToMine}
                onRetry={() => {
                    if (!isOnline) {
                        return;
                    }
                    void todoView.refetch();
                }}
            />
        </section>
    );
}

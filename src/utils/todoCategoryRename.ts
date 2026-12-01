import { normalizeTodoCategory, snapToExistingCategory, validateRequiredTodoCategory } from "./todoList.ts";

export function planTodoCategoryRename(
    from: string,
    draft: string,
    items: readonly { category?: string }[],
    categories: readonly string[],
) {
    const validation = validateRequiredTodoCategory(draft);
    if (!validation.ok || !normalizeTodoCategory(from)) {
        return { kind: "invalid" } as const;
    }
    const to = snapToExistingCategory(validation.category, categories);
    if (to === from) return { kind: "unchanged" } as const;
    const targetCount = items.filter((item) => normalizeTodoCategory(item.category) === to).length;
    return {
        kind: "rename",
        to,
        targetCount,
        confirmation: targetCount ? `將併入『${to}』（已有 ${targetCount} 項）` : null,
    } as const;
}

export async function applyTodoCategoryRename(
    plan: Extract<ReturnType<typeof planTodoCategoryRename>, { kind: "rename" }>,
    confirm: (message: string) => boolean,
    write: () => Promise<number>,
): Promise<number | null> {
    if (plan.confirmation && !confirm(plan.confirmation)) return null;
    return write();
}

export function canRenameTodoItem(
    from: string,
    category: string | undefined,
    pendingCategory: string | undefined,
): boolean {
    return Boolean(from) &&
        normalizeTodoCategory(pendingCategory ?? category) === from;
}

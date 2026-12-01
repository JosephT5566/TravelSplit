import { normalizeTodoCategory } from "./todoList.ts";

export function todoCategoryOrderKey(sheetId: string, email: string): string {
    return `tripsplit-todo-category-order::${sheetId}::${email}`;
}

export function appendTodoCategories(order: readonly string[], categories: readonly string[]): string[] {
    return [...new Set([...order, ...categories].map(normalizeTodoCategory).filter(Boolean))];
}

export function readTodoCategoryOrder(storage: Pick<Storage, "getItem">, key: string): string[] {
    try {
        const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
        return Array.isArray(value) ? appendTodoCategories(value, []) : [];
    } catch {
        return [];
    }
}

export function renameInTodoCategoryOrder(
    order: readonly string[], from: string, to: string, merge: boolean,
): string[] {
    return appendTodoCategories(
        order.filter((name) => merge ? name !== from : name !== to)
            .map((name) => name === from ? to : name),
        [],
    );
}

export function moveTodoCategory(
    order: readonly string[],
    from: string,
    to: string,
    visibleNames: readonly string[],
): string[] {
    const visible = new Set(visibleNames);
    const reordered = order.filter((name) => visible.has(name));
    const source = reordered.indexOf(from);
    const target = reordered.indexOf(to);
    if (source >= 0 && target >= 0) {
        reordered.splice(source, 1);
        reordered.splice(target, 0, from);
    }
    let index = 0;
    return order.map((name) => visible.has(name) ? reordered[index++] : name);
}

export function validateTodoLink(raw?: string): string | null {
    const link = typeof raw === "string" ? raw.trim() : "";
    if (!link) return "";
    if (Array.from(link).length > 2000 || !/^https?:\/\//i.test(link)) {
        return null;
    }
    try {
        const url = new URL(link);
        return url.protocol === "http:" || url.protocol === "https:" ? link : null;
    } catch {
        return null;
    }
}

export const TODO_LINK_ERROR = "請輸入有效的 http:// 或 https:// 網址（最多 2000 字）";

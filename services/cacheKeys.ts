export const SHEET_CONFIG_KEY = "tripsplit_sheet_config";
// v2: canonical records from GET /expenses (google-api-gcf#11), keyed by sheet only.
export const EXPENSES_KEY = "tripsplit_expenses_v2";
// Pre-#86 key (per-user raw rows); only cleared, never read.
export const LEGACY_EXPENSES_KEY = "tripsplit_expenses";
export const EXPENSES_STALE_TIME_MS = 5 * 60 * 1000;
// GET /settlement per sheet (google-api-gcf#13); same 5-minute staleTime as expenses.
export const SETTLEMENT_KEY = "tripsplit_settlement";
export const TODOS_KEY = "tripsplit_todos";
export const USER_STORAGE_KEY = "tripsplit_user";
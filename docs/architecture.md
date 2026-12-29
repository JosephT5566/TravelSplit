# Architecture Memory

## Runtime Shape

The app is a Next.js App Router project. `app/layout.tsx` installs the global PWA register component and wraps all pages with:

1. `ClientProviders`
2. `AuthProvider`
3. `ConfigProvider`
4. `ExpensesProvider`
5. `UIProvider`
6. `AppShell`

`AppShell` decides whether a route is public, signed out, waiting for sheet selection, or ready to render inside the authenticated `Layout`.
The authenticated layout gives the header and 4-tab bottom navigation (`支出`, `統計`, `待辦`, `行程`, `aria-label="主要導覽"`) their own rows and scrolls the content between them. The signed-in shell is locked to the viewport: `AppShell` wraps `Layout` in `h-dvh overflow-hidden overscroll-none`, the `Layout` grid is `h-dvh overflow-hidden`, and only `<main>` (`min-h-0 overflow-auto overscroll-y-contain`) scrolls, so overscroll cannot drag the bottom navigation (a non-fixed grid row) off the bottom edge. `/select-sheet` scrolls inside the `AppShell` wrapper instead (`overflow-y-auto overscroll-y-contain`). `html`/`body` only set `overscroll-behavior: none`; they are not `overflow: hidden` because the public travel books scroll the document.

`app/layout.tsx` sets `viewportFit: "cover"` (and `public/offline.html` has `viewport-fit=cover`), so top and bottom safe-area insets are real and every edge-anchored element accounts for them: `AppHeader` is `h-(--app-header-offset)` with `pt-[env(safe-area-inset-top)]` (`--app-header-height: 4rem` plus the inset, defined in `app/globals.css`, so content stays 4rem tall); the travel-book date strips are `sticky top-(--app-header-offset)` under the user header, or `top-0` with their own top-inset padding on public pages; public travel-book heroes add the inset to their top padding when no `AppHeader` renders; `SideDrawer`, `LoginView`, `StartupLoading`, `/select-sheet` and the desktop top-right Toast viewport add top/bottom insets; tall travel-book dialogs subtract both insets from `max-h`. `appleWebApp.statusBarStyle` stays `"default"` (opaque status bar with dark icons): `black-translucent` always draws white icons, which would be unreadable on the light header. The notification viewport sits above the navigation on mobile and in the top-right corner on desktop.
Toasts slide up from the bottom navigation on mobile and in from the right on desktop. They fade without sliding when reduced motion is enabled. The next queued toast appears after the current toast finishes closing.

## Public Travel Books

Public travel books are registered in `src/travel/registry.ts`.

- Each travel book has an `id`, `path`, source Google Doc IDs, title, date range, destinations, and metadata.
- `isPublicTravelBookPath(pathname)` normalizes trailing slash and `.html` output paths.
- Public travel books bypass auth and the main app layout in `components/AppShell.tsx`.
- `getTravelBooksForResources` maps Google Doc resource links from a sheet config to known travel books.

When adding a public travel book:

1. Add structured itinerary data under `src/travel/`.
2. Add or reuse components under `components/travel-books/`.
3. Register it in `src/travel/registry.ts`.
4. Add an App Router page under `app/<route>/page.tsx`.
5. Keep source PRD or implementation notes in `docs/` when the trip has special constraints.

## Auth

Auth uses a Cloudflare Worker as token issuer.

- Login and logout are initiated through `NEXT_PUBLIC_AUTH_PROXY`.
- The worker sets secure cookies, including a readable `is_logged_in` marker used by the frontend.
- `AuthStore` persists user profile data locally and checks cookie state on startup.
- If auth search params indicate failure, if `/me` fails, if the login cookie disappears (passive sign-out), or when `reauthenticate()` is triggered from the todo `auth-expired` status action, local user and TanStack Query caches (expenses and todos) are cleared and the active todo sync engine is disposed, while the persisted IndexedDB todo outbox is preserved so returning from login runs `/me` and resumes syncing for the same owner (or clears other owners' scopes).
- Explicit sign-out (`SideDrawer` -> `prepareSignOut()` -> `todoSyncManager.attemptSignOutFlush`) attempts a final `flushNow({ includeFailed: true })` when the todo outbox is non-empty. If unsynced changes remain (offline or failed), it closes the drawer (pausing `FocusTrap`) and opens a confirmation `AlertDialog` (`確定要登出嗎？` / `還有 N 項變更尚未同步，登出會遺失這些變更`, with `取消` / `仍要登出`). Only when the outbox is empty or the user confirms does `signOut({ clearTodoOutbox: true })` clear that owner's outbox scopes before redirecting to logout.
- If a user cookie exists but local user data is missing, the app calls `/me` through the API wrapper.

The actual ID token is expected to be protected by an HTTP-only cookie and is not read directly by frontend code.

## API and Token Refresh

`services/api.ts` is the API boundary.

- `getGcfUrl(path, sheetId)` appends the selected `sheetId` query parameter.
- `apiFetch` retries once after 401/403 or known unauthorized error codes for expense/config routes.
- `POST /add` and `PATCH /edit` only replay after a 401/403 and successful token refresh, while the original form's account and sheet are still active.
- `/todos` and `/todos/sync` requests always use a caller-pinned `sheetId` (never re-reading `getSelectedSheetId()` at send time) and opt out of treating HTTP 403 as unauthorized: `403 FORBIDDEN` does not trigger token refresh, redirect to `/`, or clear auth, and structured errors expose `error.code` (and HTTP status) via `TodoApiError`. `401 UNAUTHORIZED` shares the single-refresh queue, with `canReplayWrite` guarding `POST /todos/sync` writes (disabled for `keepalive` requests, which also skip the 15 s request timeout). If token refresh fails, Todo `GET` redirects to `/` like other GETs, whereas `POST /todos/sync` rejects with `TodoApiError` (`code: "UNAUTHORIZED"`) without redirecting so the outbox enters `auth-expired` while preserving local edits.
- Token refresh is queued so concurrent failed requests share one refresh attempt.
- GCF responses usually use `{ success, data, error }`; `/me` may return a user object directly.
- `credentials: "include"` is important because auth cookies are part of the request model.

Current GCF routes referenced by the app:

- `GET /setting`
- `GET /expenses` (`sheetId` only — every canonical record of the trip from the `expenses` tab: `payer`/`calculation` as emails, `payerName`, `settled`, `note`, `updatedAt`)
- `POST /add` (`{ payload }` with optional `note`; returns the created canonical record)
- `PATCH /edit` (`sheetId`, `{ timestamp, updatedAt, payload }` — returns the updated record; HTTP 409 `CONFLICT` with `data.current` when `updatedAt` is stale)
- `DELETE /delete` (`sheetId`, `{ timestamp, updatedAt }` — HTTP 409 `CONFLICT` with `data.current` when stale)
- `GET /settlement` (`sheetId` only — `{ members: [{ email, name, paid, owed, net }], transfers: [{ from, to, amount }] }`, computed from `expenses`, settled rows excluded; google-api-gcf#13)
- `GET /todos` (`sheetId`, optional `ownerEmail`)
- `POST /todos/sync` (`sheetId`, `{ ops }`, 1–100 mixed `create`/`update`/`delete` ops; single atomic Sheets `:batchUpdate` returning per-op `{ opId, id, status, item?, duplicate?, deleted?, alreadyGone?, message? }` and `syncedAt`; legacy single-item `POST`/`PATCH`/`DELETE /todos` endpoints remain on the backend for rollback compatibility)
- `GET /me` or equivalent current-user endpoint through the API wrapper

Deploy order: backend `google-api-gcf` `POST /todos/sync` and the canonical `expenses` tab routes (google-api-gcf#11: `GET /expenses`, `updatedAt` on `PATCH /edit` / `DELETE /delete`) and `GET /settlement` (google-api-gcf#13) must be deployed before deploying frontend builds that depend on them. The backend keeps `GET /data` only for rollback; this frontend no longer calls it or `GET /expense`. Legacy single-item todo endpoints stay available on the backend so frontend rollback remains safe.

## Sheet Selection

Multiple sheets are configured through `NEXT_PUBLIC_SHEET_ID`.

- `src/utils/sheetSelection.ts` parses available IDs and persists the selected ID.
- `useSelectedSheetId` exposes the current selection to client code.
- If only one sheet exists, `AppShell` saves it automatically.
- If multiple sheets exist and none is selected, `AppShell` redirects to `/select-sheet`.

Expenses and config should always resolve through the selected sheet unless a specific sheet override is passed.

## Expense Entry

The add and edit forms open a centered calculator dialog over the expense dialog. Each opening starts from the current total. Cancel, Escape, or a backdrop click discards the expression and leaves the form open. Applying a result updates the original-currency amount and split preview through the same form state as direct entry.

The add-expense form models the payer and the split separately. Single-person splits follow the payer until the user chooses a specific traveler. The equal and specified splits retain their inputs while the user switches modes within a draft. Only the active mode supplies the preview and the `payload.calculation` for `POST /add`. An optional `備註` textarea follows the split fields and is sent as `payload.note` (an empty string clears it on edit).

The summary displays the entry currency. Specified shares are compared to the total in that currency before exchange-rate conversion. The form shows differences below the share inputs. Attempting to save an invalid split focuses its message and preserves the draft. On mobile, the summary and actions stay at the bottom of the dialog when the on-screen keyboard is closed and scroll with the fields when it opens.

Editing existing expenses follows Option B: clicking a list row opens the read-only `支出詳情` dialog (`ExpenseDetail`) with `關閉` and `編輯` (shown even for settled rows). Clicking `編輯` keeps the same dialog, takes that `timestamp`'s canonical record straight from the cached `GET /expenses` list (no extra request; if it is missing the app shows an error and refetches instead of guessing), maps it with `mapExpenseRecordToFormDraft` (including `note`), and switches to the shared `ExpenseForm` (`編輯支出`) submitting `PATCH /edit` (`useEditExpense`) with the record's `updatedAt` and no offline outbox. The detail shows `備註` only when the note is non-empty.

On HTTP 409 `CONFLICT` (edit or delete), the app writes the server's `data.current` into the cache, keeps the edit form open with a draft rebuilt from it, and shows `資料已被其他人更新，已重新載入，請再確認後儲存。`; the next save uses the new `updatedAt`. A delete conflict shows the same message as a toast and keeps the row.

## Settlement Summary

The **結算** card on `/summary` (the former Who Owes Who card, same position) renders `GET /settlement` (google-api-gcf#13) for the whole trip: the suggested transfers (`from` → `to`, TWD, two decimals; rows involving the signed-in user are tinted and show 「我」) and each member's net (`paid - owed`, positive = receivable). No transfers shows 「都結清了」. The backend computes it from the canonical `expenses` records only and excludes rows marked `已結算 = true`, using a greedy minimum-transfer rule (most negative pays most positive, ties by email). The app does not recompute it locally; `src/utils/settlements.ts` keeps `computeGreedyTransfers` only as a parity copy for tests, plus `isSettlement` (response guard) and `buildSettlementView` (display rows). While loading the card shows 「計算中…」; if a refresh fails it keeps the last result with a warning, or shows 「無法載入結算，請重新整理。」 without one. The page's refresh button refetches both expenses and settlement.

Clients send the original decimal inputs and split mode in `payload.calculation`
alongside the numeric values used by older API deployments. The new GCF
requires `payload.calculation` and checks each affected tab before writing a
batch. If a tab has an invalid layout, `/add` returns `422 INVALID_SHEET_LAYOUT`.

The expense list rounds each personal share to two decimal places for display and omits trailing zeros.

The `expenses` tab is the single source of truth (google-api-gcf#11). The app
reads only `GET /expenses` and `GET /settlement`. Each member tab in the
spreadsheet is an old-column formula projection the backend writes on every
expense write (one row per expense the member is in, plus per-tab paid/owed/net
sums; no `FILTER` view and no separate settlement tab). The coupling is loose and
one-way: hand-editing `匯率` on a member tab only recalculates that row on that
tab, and neither `calculation` nor `GET /settlement` changes until the next
write through the API overwrites the row.

## Data Fetching and Persistence

- `services/queryClient.ts` owns the TanStack Query client and auth-clear cache helpers (`clearUserQueryCaches`, `clearUserCachesIfSignedOut`).
- `services/persister.ts` wires query persistence into IndexedDB (awaiting `idb-keyval` writes in `persistClient`).
- `services/dataFetcher.ts` contains query and mutation hooks for config, expenses, and settlement (`useSettlementQuery`, key `[SETTLEMENT_KEY, sheetId]`, `SETTLEMENT_KEY = "tripsplit_settlement"`, no email, 5-minute `staleTime`) plus `useTodosQuery` for todo reads (`services/todoCache.ts` holds `getTodosQueryKey` and `createTodosQueryOptions`; `services/expenseCache.ts` holds the expense/settlement query keys and `applyExpenseOutcomeToCache`). The expense query `[EXPENSES_KEY, sheetId]` (`EXPENSES_KEY = "tripsplit_expenses_v2"`, no email in the key) caches the whole trip's canonical records with a 5-minute `staleTime` and no `refetchOnWindowFocus`; other queries keep the global defaults. `ExpensesStore` exposes `allExpenses` (the cached trip) and `expenses` (only records the signed-in user paid for or shares in, via `filterInvolvedExpenses`), which the list, day totals, charts, and summary use. Sign-out clears the v2 key, the legacy `tripsplit_expenses` key, and the settlement key.
- Todo reads (`[TODOS_KEY, sheetId, ownerEmail]`) share the TanStack Query IndexedDB persister (`reactQuery`), use TanStack Query's default online `networkMode` (entering `fetchStatus === "paused"` when offline without cache while keeping cached reads readable offline), and do not retry 4xx `TodoApiError` responses (retrying up to 3 times only for non-4xx failures). Category grouping and per-group statistics are derived in memory from the rendered `TodoItem[]` with no extra query keys.
- Todo writes no longer use TanStack Query mutations (or `networkMode: "always"` offline rejection); all writes go through the local-first IndexedDB outbox (`tripsplit-todo-outbox`) and `POST /todos/sync` (see `## Todo Page` below). When a sync batch confirms applied ops, `todoSyncManager` writes the reconciled server items back to the TanStack Query base cache with `setQueryData(queryKey, items, previousUpdatedAt ? { updatedAt: previousUpdatedAt } : undefined)` so sync write-back preserves the previous `dataUpdatedAt` and keeps `已儲存` distinct from `已更新` (invalidating the exact key if the base cache was `undefined`).
- Confirmed `POST /add` and `PATCH /edit` responses close the form, insert or replace the returned canonical record in `[EXPENSES_KEY, sheetId]` with `setQueryData`, and then invalidate that key for a background refetch (`applyExpenseOutcomeToCache`), which also invalidates `[SETTLEMENT_KEY, sheetId]` after saved, deleted, and conflict outcomes. Confirmed deletes remove the `timestamp` the same way. A success response without a canonical record is treated as `unknown`. If the user removes themself from an expense, it stays in the cache but drops out of the involved-only views.
- Confirmed adds (`已新增支出`), edits (`已更新支出`), and deletes show a success toast in the signed-in layout. A rejected add or edit shows an error above the dialog actions (`無法新增支出，請重試。` / `無法更新支出，請重試。`), keeps the draft, and allows another submission. An unreadable response, a 20-second write deadline, or another unconfirmed write shows a warning in the dialog and blocks Save until the form closes or returns to detail (edit warns to check trip records before saving again, without saying `重新新增`).
- A failed delete shows an error toast and keeps the row. A row without a timestamp shows a warning and sends no delete request.
- `src/stores/ExpensesStore.tsx` exposes normalized expense state plus refresh status.
- `src/stores/ConfigStore.tsx` merges default TWD currency config with sheet config and persists app-level display config.

Clearing auth state (`clearExpensesCache` -> `clearUserQueryCaches` in `services/queryClient.ts`) removes both expense and todos queries across all sheets and `ownerEmail`s and immediately persists the cleaned client to IndexedDB via `persistQueryClientSave`, while leaving the separate `tripsplit-todo-outbox` store intact on passive sign-out. In addition, `components/Providers.tsx` passes an `onSuccess` callback to `PersistQueryClientProvider` that calls `clearUserCachesIfSignedOut` after restore, preventing an early startup auth clear from being undone by a later IndexedDB hydration.

## Todo Page

The authenticated `/todos` route (bottom tab `待辦`, placed left of `行程`) renders my todo list and read-only views of travel-mates' todo lists (`app/todos/page.tsx` -> `components/todos/TodosPageContent.tsx` -> `components/todos/TodoList.tsx`). `/plan` remains unchanged (travel books and external resources).

- `TodosPageContent` keys its sheet view by `[sheetId, user.email]` (matching `MainPage` in `app/page.tsx`) and tracks local `viewedEmail` state that always starts on the signed-in user (never persisted to storage or URL) and resets whenever the active sheet or signed-in account changes. `TodoMemberPills` (`role="radiogroup"`) lists all members from `sheetConfig.users` with the signed-in user first (`我`), keeping keyboard focus and scroll position across member switches while `TodoList` remounts its inner list card by `[sheetId, ownerEmail, canEdit]` so state never leaks between members.
- Viewing another member passes `canEdit={false}`: `TodoList` renders a read-only context banner (`正在檢視 {名稱} 的清單（唯讀）` with a `回到我的清單` shortcut), collapsible category section headers in default creation order, static round completion indicators in `TodoRow`, companion-specific empty/offline/error states (including `400 INVALID_PARAMS`), and no write controls. Companion views pass `{ readOnly: true }` to `useTodoView`, bypassing the outbox, reusing `useTodosQuery(sheetId, ownerEmail)` and TanStack Query/IndexedDB caching unchanged, and showing only `已更新 · HH:mm` in the status line (plus `TodoOfflineBanner` when offline). Teammate categories are never offered as suggestions in my `TodoAddRow`.
- Per-user free-text categories use the existing normalization and validation helpers. When every item is uncategorized, the card shows a flat list. With category headers, my list starts with all groups closed and allows one open group at a time, including `未分類`. A successful add, rename, merge, or save with a category opens the target group. Reordering closes all groups. Teammate groups start expanded and toggle independently. Expansion state resets when the sheet or list owner changes and is never persisted.
- My list uses the fixed `新增待辦` button above the safe-area-aware navigation. Its Vaul drawer reuses `TodoAddRow` and requires a category, with existing category chips and a `建立第一個分類` input for lists without named categories. The optional link uses the existing HTTP(S) validation. The drawer follows `visualViewport` so the scrollable fields and submit control remain above the keyboard. A successful add clears the text and link, keeps the category selected, and refocuses the text field. Closing with a text or link draft requires confirmation and restores focus to the floating button after dismissal. The floating button is hidden during drag and while the drawer is open.
- Markdown export (`TodoExportButton`) renders a compact 44 px outline button (`ClipboardCopy` icon; visible label `複製為 Markdown` at `>= 360px` and shortened to `Markdown` below `360px` while always keeping `aria-label="複製為 Markdown"`) inside `TodoList`'s `data-slot="todo-header-actions"` slot next to the `待辦清單` title on both my list and read-only teammate lists (while `TodoCopyButton` stays inside the card on teammate lists) whenever `hasData && sortedTodos.length > 0` (hidden for empty, loading, error, or offline-without-cache states; works offline from cached data with no network calls). `src/utils/todoMarkdown.ts` (`escapeMarkdownText`, `formatTodosAsMarkdown`) formats the currently viewed list as a GFM task list (`## <displayName> 的待辦清單`, grouped in UI order with `未分類` last and `### 未分類` omitted when all items are uncategorized, preserving intra-group order and `- [x]`/`- [ ]` state, backslash-escaping Markdown syntax characters). `src/utils/clipboard.ts` (`copyTextToClipboard`) tries `navigator.clipboard.writeText` first, falls back to a hidden readonly textarea + `document.execCommand("copy")`, and if both fail `TodoExportButton` opens a manual-copy dialog containing an auto-selected readonly textarea (`請長按或使用系統複製`) and restores focus to the export button on close.
- Copying items from a travel-mate's list (`TodoCopyButton` + `TodoCopyDrawer`) opens a bottom sheet grouping source items by source category (matching read-only list order; omitting headers when all items are uncategorized, non-collapsible) with per-group `已選 x / N`, 44 px per-group `全選`/`取消全選` toggles (including duplicates), and muted merge/new hints (`併入我的「…」` on case-only difference, `新分類` when absent from my list), plus a footer note (`複製後與對方的清單互不影響`). Duplicate detection remains text-only against `useTodoView(sheetId, myEmail).items` (including unsynced local items) while the drawer is open (unchecked by default, manually re-checkable). Selected items are enqueued in source `createdAt` order as `checked: false` with independent carried-over categories (normalized, capped to 30 Unicode code points, snapped case-insensitively to my existing category spellings, first spelling winning within a batch; uncategorized teammate items remain uncategorized) via `myTodoView.createMany(payloadItems)` into the local outbox (works offline). On confirm, the drawer closes immediately with a count-only toast (`已複製 N 項到我的清單`) and no in-drawer progress or error UI; copied items appear immediately in my list, sync in batches of up to 100 ops via the outbox, and surface any failures in the status line and per-item dots.
- Pure sorting, completion stats, text and category normalization/validation (`validateTodoCategory` and `validateRequiredTodoCategory`)/snapping/grouping, character counter thresholds, and error-code-to-message mapping live in `src/utils/todoList.ts`; Markdown formatting and escaping live in `src/utils/todoMarkdown.ts`; clipboard copy with execCommand fallback lives in `src/utils/clipboard.ts`; member options, copy category resolution, copy candidates/payloads, drawer candidate grouping, per-group selection toggle, and copy summaries live in `src/utils/todoCopy.ts`; pure outbox reducers, batching, scheduling, reconciliation, and overlay live in `src/utils/todoOutbox.ts`; sync status derivation, local time formatting, and `aria-live` announcement transitions live in `src/utils/todoSyncStatus.ts` (all React-free). Items are always ordered by `createdAt` oldest first within their list/group; toggling completion keeps items in place.

- Todos accept an optional external link in the add and edit forms. Link validation trims input, preserves the entered URL spelling, and accepts absolute HTTP(S) URLs up to 2,000 Unicode code points. Missing links in older cached items and outbox entries behave as empty. The link has its own 44 px action in editable and read-only rows. Valid links carry over in teammate copies and become Markdown link destinations. Link-only updates, including clearing a URL, use the existing field-level sync path. The GCF link contract from google-api-gcf#16 must deploy before this frontend.
- Named category headers on my list include an inline rename action. Renames snap to existing category spelling and require confirmation before merging. Each eligible item receives a category-only outbox update that preserves pending edits to other fields and skips items already moved elsewhere.
- My named category headers use `@dnd-kit/core`, `@dnd-kit/sortable`, and `@dnd-kit/utilities` for reordering. The sortable list shifts neighboring headers and reserves a gap while a drag overlay carries the active header. Reduced motion disables transition, drop, and grip animations. The 44px grip blocks touch scrolling from first paint so a long press can start a drag. Swipe from the category title or row content to scroll. The order is saved under `tripsplit-todo-category-order::<sheetId>::<myEmail>` in localStorage with an in-memory fallback. New names append once an order exists, empty names keep their saved slots, and `未分類` always comes last. A rename replaces the original slot, while a merge retains the target slot. The order applies to my list, its category chips, and its Markdown export. Teammate lists, their Markdown exports, and the copy drawer keep the default creation order.

### Local-First Todo Outbox and Sync

- **Storage and scope** (`services/todoOutboxStore.ts`, `services/todoSyncManager.ts`, `src/utils/todoOutbox.ts`): todo writes persist immediately to a dedicated `idb-keyval` store (`createStore("tripsplit-todo-outbox", "entries")`), separate from TanStack Query's throttled `reactQuery` persister. Entries are keyed by `<sheetId>::<ownerEmail>::<todoId>` (one entry per todo ID: `{ id, kind: "create" | "patch" | "delete", base, patch, rev, attempts, status, lastError, opId?, nextAttemptAt?, createdAt? }`, with `inflight` persisted as `pending` so reloads recover cleanly), alongside scope metadata `__meta__::<sheetId>::<ownerEmail>` for `lastSavedAt`. `AppShell` activates the single active `(sheetId, ownerEmail)` engine via `todoSyncManager.activateScope(...)`; initializing a scope clears scopes belonging to other `ownerEmail`s (`clearOtherOwnersOnInit: true`) while preserving other-sheet outboxes for the same signed-in owner so switching sheets (with a best-effort `flushNow()` triggered from `SideDrawer`) never wipes unsynced edits and flushes them when returning to that sheet. When IndexedDB is unavailable or throws (e.g. private browsing or quota errors), `createIndexedDbTodoOutboxStore` falls back to an in-memory mirror (`persistent: false`) and the status line shows `此裝置無法離線保存，請保持頁面開啟`.
- **Client IDs, merge rules, and `rev` handling** (`src/utils/todoOutbox.ts`): newly created todos receive client-generated IDs (`<13-digit-ms>-<uuid>`, `crypto.randomUUID` with `crypto.getRandomValues` fallback and monotonic ms timestamps in `TodoSyncEngine`). `applyLocalChange` merges repeated edits to the same todo before sending: a `patch` field returning to `base` drops that field and an empty `patch` removes the entry (no request sent, unless currently in-flight); `create` + `patch` folds into `create`; `create` + `delete` deletes the entry without sending (or turns into `delete` if `create` is already in-flight); `patch` + `delete` collapses to `delete`. Every effective change increments `rev` and clears `opId`. When a sync response returns, an applied entry is removed only if `current.rev === sent.rev`; if edited again while in-flight (`current.rev !== sent.rev`), it is retained and rebased onto the server-returned `item` (leaving only the remaining diff for the next batch).
- **Transport (`POST /todos/sync`)** (`services/api.ts`, `services/todoSyncEngine.ts`): `api.syncTodos` (`TodoSyncTransport` / `defaultTodoSyncTransport`) sends batched `{ ops }` payloads (1–100 ops per request, 15 s default timeout). The server response is the confirmation (Sheets `:batchUpdate` is atomic, so no read-back GET is performed): per-op `status: "applied"` updates `lastSavedAt` from `syncedAt` and reconciles the server-assigned `item` (or `deleted: true`). Lost/timed-out responses safely resend with the same persisted `opId` and client `id` (owned duplicate `create` returns `applied` + `duplicate: true`; already-gone `delete` returns `applied` + `deleted: true` + `alreadyGone: true`). Conflicts use last-write-wins (LWW) with field-level `update` patches (only changed fields are sent). Per-op `not_found` drops patched entries (`dropped`) and clears deletes; per-op `forbidden`/`invalid` and whole-request `400`/`403`/`422` mark entries `failed` immediately (`403 FORBIDDEN` never triggers logout, token refresh, redirect, or cache clearing); whole-request `401` (after refresh fails) sets `authExpired` while keeping entries `pending` without burning attempts.
- **Scheduling and concurrency** (`services/todoSyncEngine.ts`): local changes flush after **5 s** idle debounce or at most **30 s** `maxWait` from the first unsynced change (`nextFlushDelay`). Transient failures (network, timeout, `408`/`429`/`5xx`, missing/invalid op results) retry with exponential backoff **5 s -> 15 s -> 45 s -> 120 s** (cap 120 s) with **±20% jitter** (`backoffDelay`), transitioning to `failed` after 4 consecutive attempts. `online` and `visibilitychange` (`visible`) trigger an immediate flush when pending entries exist; `pagehide` and `visibilitychange` (`hidden`) dispatch one synchronous `fetch(..., { keepalive: true })` batch capped at <=100 ops and <=64 KB UTF-8 body (`buildKeepaliveSyncBatch`; overflow waits for the next foreground/reopen flush; no `beforeunload` prompt). No timers run when the outbox is empty, offline, `authExpired`, or disposed. Flushes are single-flight per engine (`inflightPromise`) and serialized across tabs with `navigator.locks.request("tripsplit-todo-outbox::<sheetId>::<ownerEmail>", ...)` when available.
- **Overlay on TanStack Query base and dropped notice** (`src/hooks/useTodoView.ts`, `components/todos/TodoList.tsx`): `useTodoView(sheetId, ownerEmail, { readOnly })` computes the visible list by applying `overlayTodos` onto the `useTodosQuery` base without ever writing optimistic edits into the base cache. Refetches replace only the base cache and re-apply the overlay so unsynced changes are never overwritten. If a refetch (or `POST /todos/sync` `not_found`) shows a locally patched item was deleted on another device, the entry becomes `dropped`; `TodoList` captures the one-time notice (`N 項已在其他裝置刪除，已移除你的變更`) into local UI state and immediately calls `dismissDropped()` to remove `dropped` entries from IndexedDB so it does not reappear on reload.
- **Offline behavior**: `src/hooks/useOnlineStatus.ts` subscribes to `online`/`offline` via `useSyncExternalStore`. Editable my-list views allow adding, toggling, editing, deleting, and copying while offline (changes persist to the outbox and sync automatically on reconnect); editable mode uses the status line instead of `TodoOfflineBanner`, while read-only teammate lists retain `TodoOfflineBanner` (`readOnly`). Offline with no cached data (`fetchStatus === "paused"` and `data === undefined`) still renders `TodoOfflineNoCacheState`. `api.syncTodos` keeps a transport-level `OFFLINE` guard while the engine skips flushing offline.
- **Status line (Option A), per-item dots, and `aria-live`** (`components/todos/TodoSyncStatusLine.tsx`, `components/todos/TodoRow.tsx`, `src/utils/todoSyncStatus.ts`):
  - A quiet 12 px status line renders directly under the header stats (`已完成 N / 全部 M`), derived by `deriveSyncStatus` in strict priority order: `failed` (`同步失敗 · N 項（點擊重試）`) > `auth-expired` (`登入已過期，登入後會繼續同步`) > `offline-pending` (`離線，N 項變更會在連線後同步`) > `offline-idle` (`離線 · 顯示 HH:mm 的資料` / `離線`) > `inflight` (`儲存中…`) > `pending` (`N 項尚未同步`, appending `（M 秒後重試）` via a 1 s ticker only during backoff) > `refreshing` (`更新中…`) > `saved` (`已儲存 · HH:mm`) > `refreshed` (`已更新 · HH:mm`). `N` counts distinct todo IDs; timestamps use local 24-hour format (`HH:mm`, `昨天 HH:mm`, or `M/D HH:mm`). Only actionable states (`pending` -> `flushNow()`, `failed` -> `retry()`, `auth-expired` -> auth proxy login redirect preserving the outbox) render as `<button>` controls with `>= 44 px` touch targets (`min-h-11 -my-3 py-3`); all other states render as `<p>`.
  - Per-item indicators (`TodoRowSyncDot` in `TodoRow.tsx`) show an orange 8 px dot (`未同步`, `pending`), a pulsing primary 8 px dot (`儲存中`, `inflight`), or a 44×44 px red 10 px dot button (`同步失敗`, `failed`) that opens a portaled Radix `Popover` displaying the item's `errorById` reason (fallback `此項目同步失敗`) with 44 px `重試` and `捨棄變更` (reverts to base or removes an unsynced create) buttons.
  - Permanently mounted `sr-only` live regions driven by `advanceSyncAnnouncementState`: `role="status" aria-live="polite"` announces only meaningful transitions (`已更新`, `已儲存`, `離線`, `已恢復連線`, and dropped notices) while staying silent on `pending`, `inflight`, `refreshing`, and offline edits; `role="alert" aria-live="assertive"` announces `failed` / `auth-expired` once on entry and clears on recovery.
- **Manual refresh (#76)**: `TodoRefreshButton` (`components/todos/TodoRefreshButton.tsx`, icon-only 44×44 outline button, `aria-label="重新整理"`, `RefreshCw`) sits in `data-slot="todo-header-actions"` left of `TodoExportButton`, on my list and on read-only teammate lists. It is shown whenever there is data (including an empty list) or after a non-403 load error, and hidden during the first load, offline-without-cache, and the 403 non-member screen (`shouldShowTodoRefresh` in `src/utils/todoList.ts`). A click calls the viewed list's own `refetch()` only (no `invalidateQueries`, no other member's query, no `staleTime` change); on my own list it first `await`s `flushNow()` so pending local edits are sent before the refetch. `refetch()` never clears the outbox; it replaces only the base cache while the overlay keeps any remaining unsynced changes. While a manual or background fetch runs the icon spins (`motion-reduce` stops the spin) and the button is `aria-disabled` (not `disabled`, so focus stays); offline it is also `aria-disabled` and describes itself with the offline notice. Success shows no Toast: the sync status line's `已更新 · HH:mm` live region announces it. A failed refetch shows an error Toast (`無法更新待辦清單，請再試一次`) and keeps the cached list; `CancelledError` is ignored and a 403 does not sign the user out. Failed `5xx` fetches use the query's existing retry (up to 3 retries), so the spinner can last several seconds before the Toast.

## Styling and UI

- Global styles live in `app/globals.css`.
- Tailwind config lives in `tailwind.config.ts`.
- Component primitives live under `components/ui/`.
- Feature UI lives directly in `components/`, `components/todos/`, or `components/travel-books/`.
- Mobile-first behavior is important. Travel-book pages must work as practical field guides, not desktop dashboards.

## PWA and Static Export

- `public/manifest.webmanifest` and `public/sw.js` support install/offline behavior (`sw.js` precaches core shell pages including `todos.html`).
- `components/PWARegister.tsx` registers the service worker.
- `public/offline.html` is the offline fallback.
- `NEXT_PUBLIC_BASE_PATH` is used when generating manifest and icon URLs for hosted static paths.

Be careful with route paths and static export behavior. Public route matching already handles `.html` normalization.

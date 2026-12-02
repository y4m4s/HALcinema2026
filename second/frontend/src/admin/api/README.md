# 管理画面 API 関数の命名・記述ルール

管理画面（`src/admin`）から API を呼ぶ関数は、すべてこのフォルダに置く。

## ファイル構成

| ファイル | 対象 API |
|---|---|
| `client.ts` | 共通処理（`request` / `AdminApiError` / `json` / `idPath`） |
| `auth.ts` | `/api/admin/auth/*` |
| `movies.ts` | `/api/admin/movies` |
| `schedules.ts` | `/api/admin/schedules` |
| `reservations.ts` | `/api/admin/reservations` |
| `seats.ts` | `/api/admin/seats` |
| `sales.ts` | `/api/admin/sales` |

画面のコンポーネントから `fetch` / `adminFetch` を直接呼ばず、必ずこのフォルダの関数を使う。

## 書き方

- `export function` で宣言する（アロー関数の `export const` は使わない）。
- 関数の直前に `// メソッド /api/admin/...` の形で対応する API を書く（設計書の API_ID と同じ表記）。
- パス中の ID は `idPath()` を通して必ずエンコードする。
- 中断が必要な取得系は、最後の引数を `signal?: AbortSignal` にする。

## 命名

**動詞 + リソース名**。動詞は HTTP メソッドに合わせる。管理画面専用なので `Admin` は付けない。

| メソッド | 動詞 | 例 |
|---|---|---|
| GET（一覧） | `list` | `listMovies()` / `listSalesTransactions()` |
| GET（1件・集計・付属情報） | `get` | `getMovie(id)` / `getSalesSummary()` / `getScheduleOptions()` |
| POST | `create` | `createMovie(input)` |
| PUT | `update` | `updateMovie(id, input)` |
| DELETE | `delete` | `deleteMovie(id)` |

作成と更新は 1 つの関数にまとめず、`create` と `update` に分ける。

例外（動詞がメソッドと一致しないもの）:

- `cancelReservation()`（DELETE だが、設計書どおり「履歴を残して座席を解放する予約取消」なので `cancel` を使う）

- `login()` / `logout()` / `postActivity()`（認証の操作系 POST）
- `getSalesExportUrl()`（通信せず、CSV ダウンロード用の URL を組み立てる）

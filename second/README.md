# HAL Cinema Second

`../mock` にある静的モックを React/Vite のフロントエンドと Go/Gin のバックエンドへ移行するためのプロジェクトです。

## 構成

- `frontend/` - React + TypeScript + Vite のフロントエンド
- `frontend/src/pages/` - `../mock/*.html` から移行した TSX ページ定義
- `frontend/src/page-scripts/` - `../mock/js/*.js` から移行した TypeScript のページ処理
- `frontend/public/css/` - `../mock/css` から移行したスタイルシート
- `frontend/public/assets/` - `../mock/assets` から移行した画像・フォントなどの静的ファイル
- `backend/` - Go + Gin の API サーバー

## データベースのセットアップ

実DBファイル `second/halcinema_members.sqlite3` は Git 管理対象外（`.gitignore`）です。クローン直後はDBが存在しないため、先に初期化スクリプトを一度実行してください。実行しないとバックエンドが `reservation schema missing` で起動に失敗します。

DBは `db/schema.sql`（テーブル定義）と `db/seed.sql`（初期データ）から再生成します。**Go さえあれば動作し、外部の `sqlite3` CLI は不要**です。

```powershell
# Windows (PowerShell)
./second/db/init.ps1
```

```bash
# macOS / Linux
bash ./second/db/init.sh
```

スクリプトは内部で `go run ./cmd/dbinit` を呼び出し、`schema.sql` → `seed.sql` の順に適用します。`schema.sql` は各テーブルを `DROP TABLE IF EXISTS` してから作り直すため、**何度実行しても安全**です（毎回まっさらな初期データ状態に戻るので、DBをリセットしたいときにも使えます）。

一般サイトの作品情報と上映枠は画面遷移・再読み込み時に `GET /api/catalog` から取得します。管理画面で保存後にサイトの再ビルドは不要です。既存DBはサーバー起動時に `movies.publication` を追加し、既存作品を「公開」として引き継ぎます。DBの再初期化は不要です。

- 新規作品は「下書き」で開始します。「公開」にすると、上映状態が「上映中」「公開予定」の作品を掲載します。「非公開」「下書き」「上映終了」は掲載・新規予約を停止します。既存予約は残ります。
- 予約対象は「上映中」の掲載作品に紐づく、公開済みで終了前の上映回です。上映状態は管理者が切り替えます。
- 上映時間の変更時は未来の上映回（下書きを含む）の終了日時を再計算します。中止・終了済みは変更しません。対象に予約履歴がある場合、上映中の回がある場合、準備時間を含めて競合する場合は作品の変更全体を保存しません。

以下は初期データ作成時の説明です。

上映回（`schedules`）は、`db/seed.sql` に置いた「作品・スクリーン・開始時刻・上映曜日」のテンプレートを、上映週（`frontend/src/page-scripts/data.ts` の `DATES` と同じ7日間）の各日へ展開して作ります。テンプレートの内容は `data.ts` の `screenSchedules` と一致させる必要があり、ズレると `npm test` の「seed.sql の上映回テンプレートは data.ts の screenSchedules と一致する」が失敗します。

> **既にDBを作成済みの場合**: 上映回の日付の持ち方を変更したため、以前のDBのままでは予約時に「指定された上映回が見つかりません」になります。初期化スクリプトを再実行してください（登録済みの会員・予約データは消えます）。

スクリプトを使わず直接実行することもできます。

```powershell
cd second/backend
go run ./cmd/dbinit
```

## 管理者認証

`/admin` 配下は管理者ログインが必要です。管理者は一般会員とは別の `admin_users`、セッションは `admin_sessions` で管理します。既存DBにはサーバー起動時に管理者用テーブルだけを追加します。既存の会員・予約データは保持されます。

初回は `second/backend` で管理者を作成してください。今回の開発用アカウントは ID `admin`、パスワード `admin` です。

```powershell
cd second/backend
$env:ADMIN_ID = 'admin'
$env:ADMIN_PASSWORD = 'admin'
go run ./cmd/server -init-admin
Remove-Item Env:ADMIN_PASSWORD
Remove-Item Env:ADMIN_ID
```

通常起動では管理者を自動作成・上書きしません。同じIDを再作成するとエラーになります。DB全体の初期化を実行した場合は管理者も削除されるため、再作成してください。

パスワードを変更する場合は同じ環境変数にIDと新しいパスワードを指定して `go run ./cmd/server -reset-admin-password` を実行します。その管理者の既存セッションもすべて失効します。`admin_users.enabled` を `0` にすると、既存セッションを含めてアクセスを拒否します。

- ログイン画面: `/admin/login`。未ログインで管理ページを開くと移動し、ログイン後は元のページへ戻ります。
- API: `POST /api/admin/auth/login`、`GET /api/admin/auth/me`、`POST /api/admin/auth/activity`、`POST /api/admin/auth/logout`。それ以外の既存管理APIも共通の認証ミドルウェアで保護します。
- 認証情報は HttpOnly Cookie で送信します。セッションは無操作30分・最大8時間で失効し、ログアウト時はサーバー側でも失効します。APIレスポンスは `Cache-Control: no-store` です。
- ダッシュボードの自動更新や認証状態の確認では、無操作期限を延長しません。クリック・キー入力・スクロールなどの実際の操作時だけ、最大1分に1回、CSRF検証付きの `/auth/activity` へ通知します。画面側も期限を監視し、期限到達時やPC復帰時に認証を再確認します。他のタブで延長済みなら継続し、失効していればログイン画面へ戻ります。
- 更新系APIは `Origin` と `X-CSRF-Token` を検証します。CSRFトークンはログイン・認証確認レスポンスで返し、ブラウザーのメモリー内だけに保持します。
- ログイン失敗は「利用者IP＋ログインID」ごとに15分間で5回までです。成功時は失敗回数をリセットし、正常ログインだけでは回数制限に達しません。同時リクエストは処理中の枠を予約して制限回避を防ぎます。制限はサーバープロセス内に保持するため、複数インスタンスでは共有ストア等へ移す必要があります。
- 本番のリバースプロキシ構成では `ADMIN_TRUSTED_PROXIES` に信頼するプロキシのIPまたはCIDRをカンマ区切りで指定し、プロキシで `X-Forwarded-For` を適切に設定してください。指定したプロキシ経由の場合だけ転送元IPを採用するため、利用者同士の制限枠を分離できます。未指定時は転送ヘッダーを信用しません。プロキシ側のレート制限も併用してください。
- 認証・CSRF検証を通過した管理APIの更新操作は、管理者ID・メソッド・パス・結果・日時を `admin_audit_log` へ記録します。リクエスト本文やパスワードは記録しません。

`npm run dev` は開発用に `ADMIN_ORIGIN=http://localhost:5173`、`ADMIN_COOKIE_SECURE=false`、`ADMIN_TRUSTED_PROXIES=127.0.0.1,::1` を設定します（明示した環境変数を優先）。Viteは利用者IPをバックエンドに転送します。5173番が使用中の場合は別ポートへ移動せずエラーで停止するため、使用中のサーバーを停止してから再起動してください。バックエンドだけをHTTPで起動する場合は、`ADMIN_COOKIE_SECURE=false` を手動で設定してください。

本番はパスワードを変更し、HTTPSで運用してください。`ADMIN_COOKIE_SECURE` は既定で `true` です。TLS終端プロキシを使う場合やフロントエンドのオリジンが異なる場合は、`ADMIN_ORIGIN=https://実際のホスト名` を指定します。未指定時はバックエンドが受け取ったスキーム・Hostと完全一致するOriginだけを許可します。開発・本番ともブラウザーからは画面とAPIを同一オリジンで配信します。

## 開発

フロントエンドの開発コマンドから、Gin バックエンドも同時に起動します。

### macOS（ターミナル）

Node.js（npm）と Go を用意し、リポジトリのルートから実行します。

```bash
# 初回のみ：DB とフロントエンドの依存パッケージを準備
bash ./second/db/init.sh
cd second/frontend
npm ci

# サーバーを起動
npm run dev
```

2回目以降は `second/frontend` で `npm run dev` を実行します。既存の DB を初期化し直すと登録データが消えるため、初期化スクリプトは通常の起動時には実行しません。

### Windows（PowerShell）

```powershell
cd second/frontend
npm.cmd run dev
```

フロントエンドは `http://localhost:5173`、バックエンドは `http://localhost:8080` で起動します。`Ctrl+C` で両方を停止できます。`/api` へのリクエストは Gin サーバーへプロキシされます。

主なページは、React のルートとして次の URL から確認できます。

- `http://localhost:5173/`
- `http://localhost:5173/works`
- `http://localhost:5173/schedule`
- `http://localhost:5173/theater`
- `http://localhost:5173/detail?id=1`

管理画面は次の URL です。

- `http://localhost:5173/admin` - ダッシュボード
- 映画
  - `http://localhost:5173/admin/movies` - 映画情報一覧
  - `http://localhost:5173/admin/movies/new` - 新規映画登録
  - `http://localhost:5173/admin/movies/M001/edit` - 映画の編集（`M001` は作品ID）
- `http://localhost:5173/admin/schedules` - スケジュール管理（日付・スクリーン・作品名・公開状態で検索）
- `http://localhost:5173/admin/schedules/new` - スケジュール登録画面
- `http://localhost:5173/admin/schedules/157/edit` - スケジュール編集画面（`157` は上映回ID）
- `http://localhost:5173/admin/sales` - 売上管理（期間・集計基準・映画で絞り込み、映画別/上映回別/券種別/支払い方法別/割引の内訳、明細、CSV出力。条件は URL のクエリに保存される）
- `http://localhost:5173/admin/reservations` - 座席予約管理（上映回の座席状況、座席図からの予約詳細確認、予約の登録・編集・取消、予約番号の検索）

管理画面のページは `frontend/src/admin/pages/` に機能ごとのフォルダで置いています（`movies/`・`schedules/`・`sales/`・`reservations/`）。URL は `frontend/src/admin/routes.ts`、表示するページは `frontend/src/admin/AdminApp.tsx`、サイドバーのメニューは `frontend/src/admin/components/AdminLayout.tsx` で設定します。

管理画面の共通CSSは `frontend/src/admin/admin.css` を入口に、`styles/` のレイアウト・共通部品・フォーム・テーブルへ分割しています。機能固有のCSSは各ページの隣（`DashboardPage.css`、`movies/movies.css`、`schedules/schedules.css`、`sales/sales.css`、`reservations/reservations.css`）に置き、その機能から読み込みます。共用カレンダーは `ScheduleWeekPicker.css` で管理します。ダッシュボードの部品（集計カード・直近7日間の売上・今日の上映データの読み込み）は `pages/dashboard/` に置いています。

売上管理はDBの支払い済み決済（`payments.status = 'paid'`）を集計します。初期表示の期間は日本時間の今月です。この期間に売上がない場合は、選択中の映画・上映回と集計基準に合わせて、実際に売上がある期間と「最新の売上月を表示」ボタンを表示します。過去のシードデータを確認するためにDBを初期化し直す必要はありません。

売上の期間は開始日・終了日のカレンダーで選ぶか、`20261101`・`2026/11/01` のように入力し、「適用」または Enter で反映します。

11月・12月の上映スケジュールは `db/seed-schedules-2026.sql` で全8スクリーンに午前・午後・夕方の枠を追加します。映画の上映時間と設定済みの準備時間を確認し、既存の上映と重なる候補は追加しません。通常の初期化にも含まれます。既存DBへ上映回だけを追加する場合は、`second/backend` で `go run ./cmd/dbinit -schedules-only` を実行してください。予約・決済は変更せず、再実行しても重複しません。

通常のDB初期化では `db/seed-sales-2026.sql` も読み込み、2026年11月・12月の日別売上、複数の映画・券種・支払方法、クーポン・追加料金・13日のサービスデーと、売上対象外の期限切れ・決済失敗のサンプルを追加します。**既存DBのデータを残して追加する場合**は、`second/backend` で `go run ./cmd/dbinit -sales-only` を実行してください。再実行しても重複しません。既存の上映回と準備時間を含めて重なるサンプル上映回は追加しません。

管理画面からアップロードしたポスター画像は `second/uploads/posters/` に保存されます（Git 管理対象外）。保存先は環境変数 `POSTER_UPLOAD_DIR` で変更できます。

座席予約管理の取消は履歴を残したまま座席を解放します。支払済み予約の返金は自動実行されません。個人情報を含む管理APIは管理者ログインが必要です（「管理者認証」を参照）。開発用アカウントのまま外部公開しないでください。

スケジュール管理の追加列・設定・重複防止トリガーはバックエンド起動時に自動移行します。既存DBへの導入時に `db/init.ps1` / `db/init.sh` を実行する必要はありません（初期化スクリプトは既存データを削除します）。準備時間は `schedule_settings.preparation_minutes` で管理し、初期値は15分です。設計・API・検証結果・既存データの扱いは [スケジュール管理 実装報告](docs/schedule-management.md) を参照してください。

`npm.cmd run build` 後は、Gin からビルド済みの React アプリを配信できます。

```powershell
cd second/backend
go run ./cmd/server
```

その後、`http://localhost:8080` を開いて確認します。

## 動作確認

```powershell
cd second/backend
go test ./...

cd ../frontend
npm.cmd run lint
npm.cmd run build
```

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { formatCount, formatJstDateTime, formatJstShowtime, formatYen } from '../../format'
import { SALES_PAGE_SIZE, getSalesBreakdown, getSalesTransactions } from '../../salesApi'
import type {
  SalesBreakdown,
  SalesBreakdownBy,
  SalesDiscountRow,
  SalesMovieRow,
  SalesPaymentMethodRow,
  SalesQuery,
  SalesScheduleRow,
  SalesTab,
  SalesTicketTypeRow,
  SalesTransactions,
} from '../../salesTypes'
import { SALES_TABS, useSalesResource, type SalesResource } from './useSalesQuery'

type SalesBreakdownTabsProps = {
  query: SalesQuery
  onChange: (patch: Partial<SalesQuery>) => void
  onDrillSchedule: (row: SalesScheduleRow) => void
  onOpenDetail: (reservationNo: string) => void
}

const loadBreakdown = (query: SalesQuery, signal: AbortSignal) =>
  getSalesBreakdown(query, query.tab as SalesBreakdownBy, signal) as Promise<SalesBreakdown>
const loadTransactions = (query: SalesQuery, signal: AbortSignal) => getSalesTransactions(query, signal)

export function SalesBreakdownTabs({ query, onChange, onDrillSchedule, onOpenDetail }: SalesBreakdownTabsProps) {
  const tabRefs = useRef<Partial<Record<SalesTab, HTMLButtonElement | null>>>({})
  const isTransactions = query.tab === 'transactions'
  const breakdown = useSalesResource(loadBreakdown, query, !isTransactions)
  const transactions = useSalesResource(loadTransactions, query, isTransactions)
  const filtered = Boolean(query.movieId || query.scheduleId)

  // 左右キーでタブを移動する（WAI-ARIA のタブの操作）
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!offset) return
    event.preventDefault()
    const next = SALES_TABS[(index + offset + SALES_TABS.length) % SALES_TABS.length].value
    onChange({ tab: next })
    tabRefs.current[next]?.focus()
  }

  return (
    <section className="admin-card admin-sales-panel" aria-label="売上の内訳">
      <div className="admin-tabs" role="tablist" aria-label="内訳の種類">
        {SALES_TABS.map((tab, index) => (
          <button
            key={tab.value}
            ref={(element) => {
              tabRefs.current[tab.value] = element
            }}
            type="button"
            role="tab"
            id={`admin-sales-tab-${tab.value}`}
            className="admin-tab"
            aria-selected={query.tab === tab.value}
            aria-controls="admin-sales-tabpanel"
            tabIndex={query.tab === tab.value ? 0 : -1}
            onClick={() => onChange({ tab: tab.value })}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div id="admin-sales-tabpanel" role="tabpanel" aria-labelledby={`admin-sales-tab-${query.tab}`} className="admin-sales-tabpanel">
        {isTransactions ? (
          <TransactionsPanel
            key={query.reservationNo}
            query={query}
            resource={transactions}
            filtered={filtered}
            onChange={onChange}
            onOpenDetail={onOpenDetail}
          />
        ) : (
          <ResourceView resource={breakdown}>
            {(data) => (
              <BreakdownTable
                data={data}
                tab={query.tab}
                filtered={filtered}
                onChange={onChange}
                onDrillSchedule={onDrillSchedule}
              />
            )}
          </ResourceView>
        )}
      </div>
    </section>
  )
}

type ResourceViewProps<T> = {
  resource: { state: SalesResource<T>; retry: () => void }
  children: (data: T) => ReactNode
}

function ResourceView<T>({ resource, children }: ResourceViewProps<T>) {
  const { state, retry } = resource
  if (state.kind === 'loading') return <p className="admin-state">読み込み中…</p>
  if (state.kind === 'error') {
    return (
      <div className="admin-state" role="alert">
        <p>{state.message}</p>
        <button type="button" className="admin-btn admin-btn--secondary" onClick={retry}>
          再読み込み
        </button>
      </div>
    )
  }
  return <>{children(state.data)}</>
}

function EmptyState({ filtered }: { filtered: boolean }) {
  return (
    <p className="admin-state">
      {filtered ? '条件に一致する売上はありません。絞り込みを解除してお試しください。' : 'この期間の売上はありません。'}
    </p>
  )
}

// 構成比（合計に対する割合）。数値と細いバーで示す。
function Share({ value, total }: { value: number; total: number }) {
  const percent = total > 0 ? (value / total) * 100 : 0
  return (
    <span className="admin-meter">
      <span className="admin-meter__track" aria-hidden="true">
        <span className="admin-meter__fill" style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
      <span className="admin-meter__value">{percent.toFixed(1)}%</span>
    </span>
  )
}

type BreakdownTableProps = {
  data: SalesBreakdown
  tab: SalesTab
  filtered: boolean
  onChange: (patch: Partial<SalesQuery>) => void
  onDrillSchedule: (row: SalesScheduleRow) => void
}

function BreakdownTable({ data, tab, filtered, onChange, onDrillSchedule }: BreakdownTableProps) {
  // 念のため、応答が今のタブのものでなければ表示しない
  if (data.by !== tab) return <p className="admin-state">読み込み中…</p>
  if (data.rows.length === 0) return <EmptyState filtered={filtered} />

  switch (data.by) {
    case 'movie':
      return <MovieTable rows={data.rows as SalesMovieRow[]} onDrill={(movieId) => onChange({ movieId, scheduleId: '', tab: 'schedule' })} />
    case 'schedule':
      return <ScheduleTable rows={data.rows as SalesScheduleRow[]} onDrill={onDrillSchedule} />
    case 'ticket-type':
      return <TicketTypeTable rows={data.rows as SalesTicketTypeRow[]} />
    case 'payment-method':
      return <PaymentMethodTable rows={data.rows as SalesPaymentMethodRow[]} />
    case 'discount':
      return <DiscountTable rows={data.rows as SalesDiscountRow[]} />
  }
}

function MovieTable({ rows, onDrill }: { rows: SalesMovieRow[]; onDrill: (movieId: string) => void }) {
  const total = rows.reduce((sum, row) => sum + row.sales, 0)
  return (
    <div className="admin-sales-table-scroll">
      <table className="admin-table admin-table--data">
        <caption className="admin-visually-hidden">映画別の売上（売上の多い順）</caption>
        <thead>
          <tr>
            <th scope="col" className="admin-table__rank">順位</th>
            <th scope="col">タイトル</th>
            <th scope="col" className="admin-table__num">売上</th>
            <th scope="col" className="admin-table__share">構成比</th>
            <th scope="col" className="admin-table__num">販売枚数</th>
            <th scope="col" className="admin-table__num">上映回数</th>
            <th scope="col" className="admin-table__num">1回あたり平均</th>
            <th scope="col" className="admin-table__actions">
              <span className="admin-visually-hidden">操作</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.movieId}>
              <td className="admin-table__rank">{index + 1}</td>
              <th scope="row" className="admin-table__name">{row.title}</th>
              <td className="admin-table__num">{formatYen(row.sales)}</td>
              <td className="admin-table__share">
                <Share value={row.sales} total={total} />
              </td>
              <td className="admin-table__num">{formatCount(row.tickets)}枚</td>
              <td className="admin-table__num">{formatCount(row.schedules)}回</td>
              <td className="admin-table__num">{formatYen(row.schedules > 0 ? Math.round(row.sales / row.schedules) : 0)}</td>
              <td className="admin-table__actions">
                <button
                  type="button"
                  className="admin-btn admin-btn--secondary admin-btn--sm"
                  onClick={() => onDrill(row.movieId)}
                  aria-label={`${row.title}の上映回別の売上を見る`}
                >
                  上映回を見る
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td />
            <th scope="row">合計</th>
            <td className="admin-table__num">{formatYen(total)}</td>
            <td />
            <td className="admin-table__num">{formatCount(rows.reduce((sum, row) => sum + row.tickets, 0))}枚</td>
            <td className="admin-table__num">{formatCount(rows.reduce((sum, row) => sum + row.schedules, 0))}回</td>
            <td />
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function ScheduleTable({ rows, onDrill }: { rows: SalesScheduleRow[]; onDrill: (row: SalesScheduleRow) => void }) {
  return (
    <>
      <div className="admin-sales-table-scroll">
        <table className="admin-table admin-table--data">
          <caption className="admin-visually-hidden">上映回別の売上（上映日時の順）</caption>
          <thead>
            <tr>
              <th scope="col">上映日時</th>
              <th scope="col">タイトル</th>
              <th scope="col">スクリーン</th>
              <th scope="col" className="admin-table__num">売上</th>
              <th scope="col" className="admin-table__num">販売枚数</th>
              <th scope="col" className="admin-table__share">座席販売率</th>
              <th scope="col" className="admin-table__actions">
                <span className="admin-visually-hidden">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.scheduleId}>
                <td className="admin-table__mono">{formatJstShowtime(row.startAt)}</td>
                <th scope="row" className="admin-table__name">{row.title}</th>
                <td>{row.screenName}</td>
                <td className="admin-table__num">{formatYen(row.sales)}</td>
                <td className="admin-table__num">{formatCount(row.tickets)}枚</td>
                <td className="admin-table__share">
                  <Share value={row.soldSeats} total={row.capacity} />
                  <span className="admin-meter__note">
                    {formatCount(row.soldSeats)}/{formatCount(row.capacity)}席
                  </span>
                </td>
                <td className="admin-table__actions">
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary admin-btn--sm"
                    onClick={() => onDrill(row)}
                    aria-label={`${formatJstShowtime(row.startAt)}の${row.title}の明細を見る`}
                  >
                    明細を見る
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-sales-note admin-sales-note--table">
        座席販売率は上映回全体の値です（確定済みの予約で埋まっている席数 ÷ 有効な座席数）。
      </p>
    </>
  )
}

function TicketTypeTable({ rows }: { rows: SalesTicketTypeRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.subtotal, 0)
  return (
    <>
      <div className="admin-sales-table-scroll">
        <table className="admin-table admin-table--data">
          <caption className="admin-visually-hidden">券種別の販売実績</caption>
          <thead>
            <tr>
              <th scope="col">券種</th>
              <th scope="col" className="admin-table__num">販売枚数</th>
              <th scope="col" className="admin-table__num">券種小計</th>
              <th scope="col" className="admin-table__share">構成比</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.ticketTypeId}>
                <th scope="row" className="admin-table__name">{row.name}</th>
                <td className="admin-table__num">{formatCount(row.tickets)}枚</td>
                <td className="admin-table__num">{formatYen(row.subtotal)}</td>
                <td className="admin-table__share">
                  <Share value={row.subtotal} total={total} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">合計</th>
              <td className="admin-table__num">{formatCount(rows.reduce((sum, row) => sum + row.tickets, 0))}枚</td>
              <td className="admin-table__num">{formatYen(total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="admin-sales-note admin-sales-note--table">
        券種小計は販売時の料金×枚数です。3D追加料金とクーポン割引は含まないため、売上の合計とは一致しません（「割引・追加料金」タブを参照）。
      </p>
    </>
  )
}

function PaymentMethodTable({ rows }: { rows: SalesPaymentMethodRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.sales, 0)
  return (
    <>
      <div className="admin-sales-table-scroll">
        <table className="admin-table admin-table--data">
          <caption className="admin-visually-hidden">支払い方法別の売上</caption>
          <thead>
            <tr>
              <th scope="col">支払い方法</th>
              <th scope="col" className="admin-table__num">決済件数</th>
              <th scope="col" className="admin-table__num">売上</th>
              <th scope="col" className="admin-table__share">構成比</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.paymentMethodId}>
                <th scope="row" className="admin-table__name">{row.name}</th>
                <td className="admin-table__num">{formatCount(row.payments)}件</td>
                <td className="admin-table__num">{formatYen(row.sales)}</td>
                <td className="admin-table__share">
                  <Share value={row.sales} total={total} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">合計</th>
              <td className="admin-table__num">{formatCount(rows.reduce((sum, row) => sum + row.payments, 0))}件</td>
              <td className="admin-table__num">{formatYen(total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="admin-sales-note admin-sales-note--table">コンビニ払いは入金確定の機能がないため、売上に含まれません。</p>
    </>
  )
}

const DISCOUNT_KIND_LABELS: Record<SalesDiscountRow['kind'], string> = {
  coupon: 'クーポン割引',
  surcharge: '追加料金',
  serviceDay: 'サービスデー',
}

function DiscountTable({ rows }: { rows: SalesDiscountRow[] }) {
  return (
    <>
      <div className="admin-sales-table-scroll">
        <table className="admin-table admin-table--data">
          <caption className="admin-visually-hidden">割引・追加料金の集計</caption>
          <thead>
            <tr>
              <th scope="col">種類</th>
              <th scope="col">項目</th>
              <th scope="col" className="admin-table__num">数量</th>
              <th scope="col" className="admin-table__num">金額</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.kind}_${row.label}`}>
                <td>
                  <span className={`admin-sales-kind admin-sales-kind--${row.kind}`}>{DISCOUNT_KIND_LABELS[row.kind]}</span>
                </td>
                <th scope="row" className="admin-table__name">{row.label}</th>
                <td className="admin-table__num">
                  {formatCount(row.count)}
                  {row.unit}
                </td>
                <td className="admin-table__num">
                  {row.kind === 'coupon' ? `−${formatYen(row.amount)}` : row.kind === 'surcharge' ? `+${formatYen(row.amount)}` : formatYen(row.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="admin-sales-note admin-sales-note--table">
        クーポン割引は売上から差し引いた額、3D追加料金は上乗せした額、サービスデーは13日の上映回にサービスデー料金で販売した額です。
      </p>
    </>
  )
}

type TransactionsPanelProps = {
  query: SalesQuery
  resource: { state: SalesResource<SalesTransactions>; retry: () => void }
  filtered: boolean
  onChange: (patch: Partial<SalesQuery>) => void
  onOpenDetail: (reservationNo: string) => void
}

function TransactionsPanel({ query, resource, filtered, onChange, onOpenDetail }: TransactionsPanelProps) {
  const [keyword, setKeyword] = useState(query.reservationNo)

  const search = () => onChange({ reservationNo: keyword.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })

  return (
    <>
      <form
        className="admin-sales-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          search()
        }}
      >
        <label className="admin-search">
          <span className="admin-search__icon" aria-hidden="true" />
          <span className="admin-visually-hidden">予約番号で検索</span>
          <input
            type="search"
            value={keyword}
            inputMode="text"
            maxLength={11}
            placeholder="予約番号で検索（例：R0000000123）"
            onChange={(event) => setKeyword(event.target.value)}
          />
        </label>
        <button type="submit" className="admin-btn admin-btn--secondary">
          検索
        </button>
        {query.reservationNo && (
          <button
            type="button"
            className="admin-link"
            onClick={() => {
              setKeyword('')
              onChange({ reservationNo: '' })
            }}
          >
            検索をクリア
          </button>
        )}
      </form>

      <ResourceView resource={resource}>
        {(data) =>
          data.rows.length === 0 ? (
            query.reservationNo ? (
              <p className="admin-state">予約番号「{query.reservationNo}」に一致する明細はありません。</p>
            ) : (
              <EmptyState filtered={filtered} />
            )
          ) : (
            <>
              <div className="admin-sales-table-scroll">
                <table className="admin-table admin-table--data">
                  <caption className="admin-visually-hidden">売上明細（新しい順）</caption>
                  <thead>
                    <tr>
                      <th scope="col">予約番号</th>
                      <th scope="col">購入日時</th>
                      <th scope="col">上映日時</th>
                      <th scope="col">タイトル／スクリーン</th>
                      <th scope="col" className="admin-table__num">枚数</th>
                      <th scope="col" className="admin-table__num">金額</th>
                      <th scope="col">支払い方法</th>
                      <th scope="col" className="admin-table__actions">
                        <span className="admin-visually-hidden">操作</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.reservationNo}>
                        <th scope="row" className="admin-table__mono">{row.reservationNo}</th>
                        <td className="admin-table__mono">{formatJstDateTime(row.paidAt)}</td>
                        <td className="admin-table__mono">{formatJstShowtime(row.startAt)}</td>
                        <td>
                          <p className="admin-table__name">{row.movieTitle}</p>
                          <p className="admin-table__en">{row.screenName}</p>
                        </td>
                        <td className="admin-table__num">{formatCount(row.tickets)}枚</td>
                        <td className="admin-table__num">{formatYen(row.amount)}</td>
                        <td>{row.paymentMethods}</td>
                        <td className="admin-table__actions">
                          <button
                            type="button"
                            className="admin-btn admin-btn--secondary admin-btn--sm"
                            onClick={() => onOpenDetail(row.reservationNo)}
                            aria-label={`予約番号${row.reservationNo}の詳細を見る`}
                          >
                            詳細
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                total={data.total}
                page={data.page}
                pageSize={data.pageSize || SALES_PAGE_SIZE}
                onPage={(page) => onChange({ page })}
              />
            </>
          )
        }
      </ResourceView>
    </>
  )
}

// ページ番号は「最初・最後・現在の前後2ページ」だけ表示し、間は「…」で省略する。
function pageNumbers(current: number, count: number) {
  const pages = new Set([1, count, current - 2, current - 1, current, current + 1, current + 2])
  const sorted = [...pages].filter((page) => page >= 1 && page <= count).sort((a, b) => a - b)
  const result: (number | 'gap')[] = []
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) result.push('gap')
    result.push(page)
  })
  return result
}

function Pagination({ total, page, pageSize, onPage }: { total: number; page: number; pageSize: number; onPage: (page: number) => void }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const start = (page - 1) * pageSize
  return (
    <nav className="admin-pagination admin-sales-pagination" aria-label="明細のページ送り">
      <p className="admin-pagination__summary">
        全{formatCount(total)}件中 {formatCount(Math.min(total, start + 1))}〜{formatCount(Math.min(total, start + pageSize))}件を表示
      </p>
      {pageCount > 1 && (
        <div className="admin-pagination__pages">
          <button type="button" className="admin-page-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="前のページ">
            ‹
          </button>
          {pageNumbers(page, pageCount).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} className="admin-page-gap" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className="admin-page-btn"
                onClick={() => onPage(item)}
                aria-current={item === page ? 'page' : undefined}
                aria-label={`${item}ページ目`}
              >
                {item}
              </button>
            ),
          )}
          <button
            type="button"
            className="admin-page-btn"
            onClick={() => onPage(page + 1)}
            disabled={page >= pageCount}
            aria-label="次のページ"
          >
            ›
          </button>
        </div>
      )}
    </nav>
  )
}

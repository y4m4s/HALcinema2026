import { useEffect, useMemo, useState } from 'react'
import { listMovies } from '../../api/movies'
import { AdminLayout } from '../../components/AdminLayout'
import { formatJstShowtime } from '../../format'
import { getSalesExportUrl, getSalesSummary, getSalesTrends } from '../../api/sales'
import type { SalesFilterQuery, SalesInterval, SalesScheduleRow } from '../../salesTypes'
import type { AdminMovie } from '../../types'
import { lastTwelveMonths } from './dateRange'
import { SalesBreakdownTabs } from './SalesBreakdownTabs'
import { SalesDetailDialog } from './SalesDetailDialog'
import { SalesFilterBar } from './SalesFilterBar'
import { SalesSummaryCards } from './SalesSummaryCards'
import { SalesTrendChart } from './SalesTrendChart'
import { SALES_TABS, useSalesQuery, useSalesResource } from './useSalesQuery'
import './sales.css'

const loadSummary = (filter: SalesFilterQuery, signal: AbortSignal) => getSalesSummary(filter, signal)
const loadTrends = (filter: SalesFilterQuery & { interval: SalesInterval }, signal: AbortSignal) => getSalesTrends(filter, signal)

// 売上管理（/admin/sales）。
// 絞り込み → 集計カード → 推移 → 内訳タブ（映画 → 上映回 → 明細 → 詳細）を1ページで完結させる。
// 画面の状態は URL のクエリに持たせ、再読み込みや URL の共有でも同じ表示になるようにする。
export function SalesPage() {
  const { query, update } = useSalesQuery()
  const [movies, setMovies] = useState<AdminMovie[] | null>(null)
  const [moviesFailed, setMoviesFailed] = useState(false)
  const [detailNo, setDetailNo] = useState('')
  const [scheduleLabels, setScheduleLabels] = useState<Record<string, string>>({})

  // 映画の選択肢。読み込めなくても売上の表示は続ける。
  useEffect(() => {
    let active = true
    listMovies()
      .then((list) => active && setMovies(list))
      .catch(() => active && setMoviesFailed(true))
    return () => {
      active = false
    }
  }, [])

  // カードと推移はタブやページの切り替えでは読み直さないよう、関係する条件だけで作る。
  const { from, to, basis, movieId, scheduleId, interval } = query
  const filter = useMemo<SalesFilterQuery>(() => ({ from, to, basis, movieId, scheduleId }), [from, to, basis, movieId, scheduleId])
  // 日別は選択中の期間、月別はグラフとして推移が読めるよう終了日までの直近12か月を集計する。
  const trendArgs = useMemo(
    () => (interval === 'month' ? { ...filter, ...lastTwelveMonths(to), interval } : { ...filter, interval }),
    [filter, interval, to],
  )
  const summary = useSalesResource(loadSummary, filter)
  const trends = useSalesResource(loadTrends, trendArgs)

  const drillSchedule = (row: SalesScheduleRow) => {
    setScheduleLabels((prev) => ({ ...prev, [row.scheduleId]: `${formatJstShowtime(row.startAt)} ${row.title}` }))
    update({ movieId: row.movieId, scheduleId: String(row.scheduleId), tab: 'transactions' })
  }

  const tabLabel = SALES_TABS.find((tab) => tab.value === query.tab)?.label ?? ''

  return (
    <AdminLayout active="sales" eyebrow="ADMIN / SALES" title="売上管理">
      {/* 条件と、その条件での集計結果を横に並べ、変更の結果がすぐ隣で分かるようにする */}
      <div className="admin-sales-overview">
        <SalesFilterBar
          query={query}
          movies={movies}
          moviesFailed={moviesFailed}
          scheduleLabel={scheduleLabels[query.scheduleId] ?? '選択中の上映回'}
          onChange={update}
        />

        <SalesSummaryCards state={summary.state} onRetry={summary.retry} onSelectPeriod={update} />
      </div>

      <SalesTrendChart
        from={trendArgs.from}
        to={trendArgs.to}
        state={trends.state}
        interval={query.interval}
        exportUrl={getSalesExportUrl({ ...query, from: trendArgs.from, to: trendArgs.to }, 'trends')}
        onIntervalChange={(next) => update({ interval: next, page: query.page })}
        onRetry={trends.retry}
      />

      <SalesBreakdownTabs query={query} onChange={update} onDrillSchedule={drillSchedule} onOpenDetail={setDetailNo} />

      {/* どこまでスクロールしても押せるよう、画面右下に固定する。出力するのは表示中のタブの内容。 */}
      <a className="admin-btn admin-btn--primary admin-fab" href={getSalesExportUrl(query, query.tab)} download>
        <span className="admin-fab__icon" aria-hidden="true" />
        CSV出力（{tabLabel}）
      </a>

      {detailNo && <SalesDetailDialog key={detailNo} reservationNo={detailNo} onClose={() => setDetailNo('')} />}
    </AdminLayout>
  )
}

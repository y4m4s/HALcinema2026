import type { ReactNode } from 'react'
import { formatCount, formatYen } from '../../format'
import type { SalesTrends } from '../../salesTypes'
import type { SalesResource } from '../sales/useSalesQuery'
import { growth } from '../sales/comparison'

type KpiProps = { label: string; en: string; value: ReactNode; unit?: string; sub?: ReactNode; href?: string; loading: boolean }

// 集計カード1枚。押すと詳しい管理画面へ移動できる。
function Kpi({ label, en, value, unit, sub, href, loading }: KpiProps) {
  const body = (
    <>
      <p className="admin-stat__label">
        <span className="admin-stat__ja">{label}</span>
        <span className="admin-stat__en">{en}</span>
      </p>
      <div>
        <p className="admin-stat__value">
          {loading ? (
            <span className="admin-skeleton admin-skeleton--wide" aria-label="読み込み中" />
          ) : (
            <>
              <span className="admin-stat__num admin-stat__num--compact">{value}</span>
              {unit && <span className="admin-stat__unit">{unit}</span>}
            </>
          )}
        </p>
        {!loading && sub && <div className="dashboard-kpi__sub">{sub}</div>}
      </div>
    </>
  )
  return href ? (
    <a className="admin-card admin-stat dashboard-kpi dashboard-kpi--link" href={href}>
      {body}
    </a>
  ) : (
    <section className="admin-card admin-stat dashboard-kpi">{body}</section>
  )
}

type Props = { edit: () => void; date: string; week: SalesResource<SalesTrends>; month: SalesResource<SalesTrends> }

export function DashboardKpis({ date, week, month, edit }: Props) {
  return (
    <div className="dashboard-kpis" aria-label="購入日別の売上と販売枚数">
      {([week, month]).map((resource, index) => {
        const point = resource.kind === 'ready' ? resource.data.points.at(-1) : undefined
        const from = index ? date.slice(0, 7) + '-01' : date
        const comparison = index ? '前月同期間比' : '先週同曜日比'
        return (['sales', 'tickets'] as const).map((metric) => {
          const sales = metric === 'sales'
          if (index && !sales) {
            const target = point?.target
            const delta = (point?.sales ?? 0) - (target ?? 0)
            return <Kpi key="target" label="今月の目標達成率" en="TARGET" loading={resource.kind === 'loading'}
              value={target && point ? (point.sales / target * 100).toFixed(1) : point ? '未設定' : '—'}
              unit={target ? '%' : undefined}
              sub={target ? <span>{delta >= 0 ? '達成 +' : 'あと '}{formatYen(Math.abs(delta))}</span>
                : point ? <button className="admin-link" onClick={edit}>目標を設定</button> : '目標を読み込めませんでした'} />
          }
          const label = (index ? '今月の' : '本日の') + (sales ? '売上' : '販売枚数')
          const current = point?.[metric] ?? 0
          const previous = point?.previous[metric] ?? 0
          const tone = !previous || current === previous ? '' : current > previous ? 'dashboard-kpi__up' : 'dashboard-kpi__down'
          return <Kpi key={label} label={label} en={metric.toUpperCase()}
            href={`/admin/sales?from=${from}&to=${date}`}
            loading={resource.kind === 'loading'}
            value={point ? (sales ? formatYen(current) : formatCount(current)) : '—'}
            unit={!sales && point ? '枚' : undefined}
            sub={point ? <span>{comparison} <strong className={tone}>{growth(current, previous)}</strong></span> : '集計を読み込めませんでした'}
          />
        })
      })}
    </div>
  )
}

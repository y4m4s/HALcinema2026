package main

import "time"

type salesDay struct{ full, elapsed salesTotals }

func (t *salesTotals) add(other salesTotals) {
	t.Sales += other.Sales
	t.Tickets += other.Tickets
	t.Reservations += other.Reservations
}

// 月末を越える場合は比較先の末日まで。終了した月同士は月全体を比較する。
func trendPeriods(days map[string]salesDay, f salesFilter, interval string, now time.Time) []salesTrendPoint {
	points := []salesTrendPoint{}
	for start := f.From; !start.After(f.To); {
		month := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, salesLocation)
		end := start
		period := formatSalesDate(start)
		if interval == salesIntervalMonth {
			end = month.AddDate(0, 1, -1)
			if end.After(f.To) {
				end = f.To
			}
			period = month.Format("2006-01")
		}
		throughNow := f.Basis == salesBasisPurchase && !now.Before(start) && now.Before(end.AddDate(0, 0, 1))
		sum := func(offset int) salesTotals {
			first, last := start, end
			if throughNow {
				last = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, salesLocation)
			}
			partial := throughNow
			if interval == salesIntervalDay {
				first = first.AddDate(0, 0, offset)
				last = first
			} else {
				target := month.AddDate(0, offset, 0)
				limit := target.AddDate(0, 1, -1)
				first = target.AddDate(0, 0, start.Day()-1)
				if last.Day() > limit.Day() || (!throughNow && last.Equal(month.AddDate(0, 1, -1))) {
					last = limit
					partial = false
				} else {
					last = target.AddDate(0, 0, last.Day()-1)
				}
			}
			var total salesTotals
			for d := first; !d.After(last); d = d.AddDate(0, 0, 1) {
				day := days[formatSalesDate(d)]
				if partial && d.Equal(last) {
					total.add(day.elapsed)
				} else {
					total.add(day.full)
				}
			}
			return total
		}
		current := sum(0)
		point := salesTrendPoint{Period: period, Sales: current.Sales, Tickets: current.Tickets, Reservations: current.Reservations}
		if interval == salesIntervalMonth {
			point.Previous = sum(-1)
			year := sum(-12)
			point.LastYear = &year
		} else {
			point.Previous = sum(-7)
		}
		points = append(points, point)
		start = end.AddDate(0, 0, 1)
	}
	return points
}

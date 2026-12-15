package main

import (
	"testing"
	"time"
)

func TestTrendComparisonCutoffs(t *testing.T) {
	now := time.Date(2024, 3, 30, 11, 0, 0, 0, salesLocation)
	days := map[string]salesDay{
		"2024-03-30": {full: salesTotals{Sales: 500}, elapsed: salesTotals{Sales: 100}},
		"2024-03-23": {full: salesTotals{Sales: 300}, elapsed: salesTotals{Sales: 200}},
		"2024-02-29": {full: salesTotals{Sales: 400, Tickets: 3}},
		"2023-03-30": {full: salesTotals{Sales: 800}, elapsed: salesTotals{Sales: 600}},
		"2023-03-31": {full: salesTotals{Sales: 700}},
	}
	f := mustSalesFilter(t, "from=2024-03-01&to=2024-03-30")
	daily := trendPeriods(days, f, salesIntervalDay, now)[29]
	if daily.Sales != 100 || daily.Previous.Sales != 200 {
		t.Fatalf("weekday: %+v", daily)
	}
	month := trendPeriods(days, f, salesIntervalMonth, now)[0]
	if month.Sales != 400 || month.Previous.Sales != 400 || month.Previous.Tickets != 3 || month.LastYear.Sales != 600 {
		t.Fatalf("month: %+v", month)
	}
	f = mustSalesFilter(t, "from=2024-03-01&to=2024-03-31")
	closed := trendPeriods(days, f, salesIntervalMonth, now.AddDate(0, 1, 0))[0]
	if closed.Sales != 800 || closed.LastYear.Sales != 1500 {
		t.Fatalf("closed: %+v", closed)
	}
	f.Basis = salesBasisScreening
	if screening := trendPeriods(days, f, salesIntervalMonth, now)[0]; screening.Sales != 800 {
		t.Fatalf("screening: %+v", screening)
	}
}

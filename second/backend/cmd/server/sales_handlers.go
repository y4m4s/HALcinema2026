package main

import (
	"encoding/csv"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

// 売上管理API。
func registerSalesAdminRoutes(api *gin.RouterGroup, sales *salesStore) {
	group := api.Group("/sales")
	group.PATCH("/targets", sales.updateTargets)

	group.GET("/summary", func(c *gin.Context) {
		filter, err := parseSalesFilter(c.Request.URL.Query())
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		summary, err := sales.Summary(c.Request.Context(), filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, summary)
	})

	group.GET("/trends", func(c *gin.Context) {
		query := c.Request.URL.Query()
		filter, err := parseSalesFilter(query)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		interval, err := parseSalesInterval(query.Get("interval"))
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		trends, err := sales.Trends(c.Request.Context(), filter, interval)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, trends)
	})

	group.GET("/breakdown", func(c *gin.Context) {
		query := c.Request.URL.Query()
		filter, err := parseSalesFilter(query)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		by, err := parseSalesBreakdownBy(query.Get("by"))
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		breakdown, err := sales.Breakdown(c.Request.Context(), filter, by)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, breakdown)
	})

	group.GET("/transactions", func(c *gin.Context) {
		query := c.Request.URL.Query()
		filter, err := parseSalesFilter(query)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		page, err := parseSalesPageParams(query)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		list, err := sales.Transactions(c.Request.Context(), filter, page)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, list)
	})

	group.GET("/transactions/:reservationNo", func(c *gin.Context) {
		detail, err := sales.TransactionDetail(c.Request.Context(), c.Param("reservationNo"))
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, detail)
	})

	group.GET("/export.csv", func(c *gin.Context) {
		exportSalesCSV(c, sales)
	})
}

// exportSalesCSV は画面で表示中のタブ（view）と同じ条件・内容をCSVで返す。
func exportSalesCSV(c *gin.Context, sales *salesStore) {
	query := c.Request.URL.Query()
	filter, err := parseSalesFilter(query)
	if err != nil {
		writeSalesStoreError(c, err)
		return
	}
	ctx := c.Request.Context()
	view := query.Get("view")

	var (
		header []string
		rows   [][]string
	)
	switch view {
	case "trends":
		interval, err := parseSalesInterval(query.Get("interval"))
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		trends, err := sales.Trends(ctx, filter, interval)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"期間", "売上（円）", "販売枚数", "予約件数"}
		for _, p := range trends.Points {
			rows = append(rows, []string{p.Period, itoa(p.Sales), itoa(p.Tickets), itoa(p.Reservations)})
		}
	case salesByMovie:
		list, err := sales.breakdownByMovie(ctx, filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"作品ID", "タイトル", "売上（円）", "販売枚数", "予約件数", "上映回数", "1回あたり平均（円）"}
		for _, r := range list {
			rows = append(rows, []string{r.MovieID, r.Title, itoa(r.Sales), itoa(r.Tickets), itoa(r.Reservations),
				itoa(r.Schedules), itoa(roundedAverage(r.Sales, r.Schedules))})
		}
	case salesBySchedule:
		list, err := sales.breakdownBySchedule(ctx, filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"上映日時", "タイトル", "スクリーン", "売上（円）", "販売枚数", "予約件数", "販売席数", "有効座席数", "座席販売率（%）"}
		for _, r := range list {
			rows = append(rows, []string{formatSalesTimestamp(r.StartAt), r.Title, r.ScreenName, itoa(r.Sales),
				itoa(r.Tickets), itoa(r.Reservations), itoa(r.SoldSeats), itoa(r.Capacity), occupancyPercent(r.SoldSeats, r.Capacity)})
		}
	case salesByTicketType:
		list, err := sales.breakdownByTicketType(ctx, filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"券種", "販売枚数", "券種小計（円）", "予約件数"}
		for _, r := range list {
			rows = append(rows, []string{r.Name, itoa(r.Tickets), itoa(r.Subtotal), itoa(r.Reservations)})
		}
	case salesByPaymentMethod:
		list, err := sales.breakdownByPaymentMethod(ctx, filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"支払い方法", "決済件数", "売上（円）"}
		for _, r := range list {
			rows = append(rows, []string{r.Name, itoa(r.Payments), itoa(r.Sales)})
		}
	case salesByDiscount:
		list, err := sales.breakdownByDiscount(ctx, filter)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		header = []string{"種類", "項目", "数量", "単位", "金額（円）"}
		for _, r := range list {
			rows = append(rows, []string{discountKindLabel(r.Kind), r.Label, itoa(r.Count), r.Unit, itoa(r.Amount)})
		}
	case "transactions":
		page, err := parseSalesPageParams(query)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		page.Page, page.PageSize = 1, salesExportMaxRows
		list, err := sales.Transactions(ctx, filter, page)
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
		if list.Total > salesExportMaxRows {
			writeAPIError(c, http.StatusBadRequest, "明細が10,000件を超えるため出力できません。期間を短くしてください。")
			return
		}
		header = []string{"予約番号", "購入日時", "上映日時", "タイトル", "スクリーン", "枚数", "金額（円）", "支払い方法"}
		for _, r := range list.Rows {
			rows = append(rows, []string{r.ReservationNo, formatSalesTimestamp(r.PaidAt), formatSalesTimestamp(r.StartAt),
				r.MovieTitle, r.ScreenName, itoa(r.Tickets), itoa(r.Amount), r.PaymentMethods})
		}
	default:
		writeSalesStoreError(c, salesValidationError{Fields: map[string]string{"view": "出力する内容を選び直してください"}})
		return
	}

	fileName := fmt.Sprintf("sales_%s_%s_%s-%s.csv", strings.ReplaceAll(view, "-", "_"), filter.Basis,
		filter.From.Format("20060102"), filter.To.Format("20060102"))
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="`+fileName+`"`)
	c.Header("Cache-Control", "no-store")
	c.Status(http.StatusOK)

	// Excel で文字化けしないよう UTF-8 の BOM を付ける。
	if _, err := c.Writer.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
		return
	}
	writer := csv.NewWriter(c.Writer)
	writer.UseCRLF = true
	_ = writer.Write(header)
	for _, row := range rows {
		for i := range row {
			row[i] = csvSafe(row[i])
		}
		_ = writer.Write(row)
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		log.Printf("sales csv write error: %v", err)
	}
}

func itoa(value int) string {
	return strconv.Itoa(value)
}

// occupancyPercent は小数第1位までの百分率を返す（整数演算で四捨五入）。
func occupancyPercent(sold, capacity int) string {
	if capacity <= 0 {
		return ""
	}
	tenths := (sold*1000 + capacity/2) / capacity
	return fmt.Sprintf("%d.%d", tenths/10, tenths%10)
}

func discountKindLabel(kind string) string {
	switch kind {
	case "coupon":
		return "クーポン割引"
	case "surcharge":
		return "追加料金"
	case "serviceDay":
		return "サービスデー"
	}
	return kind
}

// csvSafe は表計算ソフトで数式として実行されないよう、先頭が記号の文字列を無害化する。
func csvSafe(value string) string {
	if value == "" {
		return value
	}
	switch value[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + value
	}
	return value
}

func writeSalesStoreError(c *gin.Context, err error) {
	var validation salesValidationError
	switch {
	case errors.As(err, &validation):
		c.JSON(http.StatusBadRequest, gin.H{"error": validation.Error(), "fields": validation.Fields})
	case errors.Is(err, errSalesTransactionNotFound):
		writeAPIError(c, http.StatusNotFound, "売上明細が見つかりません。")
	default:
		log.Printf("sales admin error: %v", err)
		writeAPIError(c, http.StatusInternalServerError, "売上情報の取得に失敗しました。")
	}
}

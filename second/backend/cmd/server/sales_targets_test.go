package main

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestMonthlyTargets(t *testing.T) {
	env := openTestSalesEnv(t)
	router := gin.New()
	registerSalesAdminRoutes(router.Group("/api/admin"), env.store)
	save := func(body string, want int) {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("PATCH", "/api/admin/sales/targets", strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("save %d %s", w.Code, w.Body.String())
		}
	}
	check := func(query string, want int64) {
		res, err := env.store.Trends(context.Background(), mustSalesFilter(t, "from=2026-01-01&to=2026-01-31"+query), salesIntervalMonth)
		if err != nil || len(res.Points) != 1 || res.Points[0].Target != want {
			t.Fatalf("targets %+v %v", res, err)
		}
	}
	save(`{"2026-01":10000000,"2026-02":9000000}`, 204)
	save(`{"2026-01":12,"2026-02":0}`, 400)
	save(`{"2026-13":1}`, 400)
	check("", 10000000)
	check("&basis=screening", 0)
	save(`{"2026-01":12000000}`, 204)
	check("", 12000000)
	save(`{"2026-01":null}`, 204)
	check("", 0)
}

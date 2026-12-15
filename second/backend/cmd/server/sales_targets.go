package main

import (
	"context"
	"time"

	"github.com/gin-gonic/gin"
)

func (s *salesStore) loadTargets(ctx context.Context, points []salesTrendPoint) error {
	if len(points) == 0 {
		return nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT period,amount FROM sales_targets WHERE period BETWEEN ? AND ?`, points[0].Period, points[len(points)-1].Period)
	if err != nil {
		return err
	}
	defer rows.Close()
	amounts := map[string]int64{}
	for rows.Next() {
		var period string
		var amount int64
		if err := rows.Scan(&period, &amount); err != nil {
			return err
		}
		amounts[period] = amount
	}
	for i := range points {
		points[i].Target = amounts[points[i].Period]
	}
	return rows.Err()
}

// 編集した月だけを一括保存。明示的な null は目標の解除。
func (s *salesStore) updateTargets(c *gin.Context) {
	var changes map[string]*int64
	if err := c.ShouldBindJSON(&changes); err != nil || len(changes) == 0 || len(changes) > 12 {
		c.JSON(400, gin.H{"error": "変更する月と目標額を指定してください。"})
		return
	}
	for period, amount := range changes {
		if _, err := time.Parse("2006-01", period); err != nil || (amount != nil && (*amount < 1 || *amount > 999999999999)) {
			c.JSON(400, gin.H{"error": "対象月と目標額（1〜12桁の整数）を確認してください。"})
			return
		}
	}
	ctx := c.Request.Context()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		writeSalesStoreError(c, err)
		return
	}
	defer tx.Rollback()
	for period, amount := range changes {
		if amount == nil {
			_, err = tx.ExecContext(ctx, `DELETE FROM sales_targets WHERE period=?`, period)
		} else {
			_, err = tx.ExecContext(ctx, `INSERT INTO sales_targets(period,amount) VALUES(?,?) ON CONFLICT(period) DO UPDATE SET amount=excluded.amount`, period, *amount)
		}
		if err != nil {
			writeSalesStoreError(c, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeSalesStoreError(c, err)
		return
	}
	c.Status(204)
}

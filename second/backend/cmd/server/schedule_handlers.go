package main

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

func registerScheduleAdminRoutes(api *gin.RouterGroup, store *scheduleStore) {
	group := api.Group("/schedules")
	group.GET("", func(c *gin.Context) {
		list, err := store.List(c.Request.Context(), scheduleFilter{Date: c.Query("date"), ScreenID: c.Query("screenId"), Query: c.Query("q"), Status: c.Query("status"), Order: c.Query("order")})
		if err != nil {
			writeScheduleError(c, err)
			return
		}
		c.JSON(http.StatusOK, list)
	})
	group.GET("/options", func(c *gin.Context) {
		screens, err := store.Screens(c.Request.Context())
		if err != nil {
			writeScheduleError(c, err)
			return
		}
		minutes, err := store.PreparationMinutes(c.Request.Context())
		if err != nil {
			writeScheduleError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"screens": screens, "preparationMinutes": minutes})
	})
	group.GET("/:id", func(c *gin.Context) {
		id, ok := readScheduleID(c)
		if !ok {
			return
		}
		item, err := store.Get(c.Request.Context(), id)
		if err != nil {
			writeScheduleError(c, err)
			return
		}
		c.JSON(http.StatusOK, item)
	})
	save := func(c *gin.Context) {
		var id int64
		if c.Request.Method == http.MethodPut {
			var ok bool
			id, ok = readScheduleID(c)
			if !ok {
				return
			}
		}
		limitJSONBody(c)
		var input scheduleInput
		if err := c.ShouldBindJSON(&input); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		item, err := store.Save(c.Request.Context(), id, input)
		if err != nil {
			writeScheduleError(c, err)
			return
		}
		status := http.StatusOK
		if id == 0 {
			status = http.StatusCreated
		}
		c.JSON(status, item)
	}
	group.POST("", save)
	group.PUT("/:id", save)
	group.DELETE("/:id", func(c *gin.Context) {
		id, ok := readScheduleID(c)
		if !ok {
			return
		}
		if err := store.Delete(c.Request.Context(), id); err != nil {
			writeScheduleError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	})
}

func readScheduleID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id < 1 {
		writeScheduleError(c, errScheduleNotFound)
		return 0, false
	}
	return id, true
}

func writeScheduleError(c *gin.Context, err error) {
	var fields scheduleFieldError
	switch {
	case errors.As(err, &fields):
		c.JSON(http.StatusBadRequest, gin.H{"error": fields.Error(), "fields": fields.Fields})
	case errors.Is(err, errScheduleNotFound):
		writeAPIError(c, http.StatusNotFound, err.Error())
	case errors.Is(err, errScheduleConflict), strings.Contains(err.Error(), "schedule overlaps"):
		c.JSON(http.StatusConflict, gin.H{"error": errScheduleConflict.Error(), "fields": gin.H{"startTime": errScheduleConflict.Error()}})
	case errors.Is(err, errScheduleLocked), errors.Is(err, errScheduleStatusReserved), errors.Is(err, errScheduleReserved), errors.Is(err, errScheduleCancelled), errors.Is(err, errScheduleStartHistory):
		writeAPIError(c, http.StatusConflict, err.Error())
	default:
		log.Printf("schedule admin error: %v", err)
		writeAPIError(c, http.StatusInternalServerError, "上映スケジュールの処理に失敗しました。")
	}
}

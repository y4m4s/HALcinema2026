package main

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

// registerTicketRoutes はお客様側の発券API。会員は自分の予約、非会員は予約照会と同じ本人確認で発券する。
func registerTicketRoutes(api *gin.RouterGroup, reservations *reservationStore, members *memberStore) {
	api.POST("/members/reservations/:no/ticket", func(c *gin.Context) {
		member, err := members.MemberByToken(c.Request.Context(), bearerToken(c))
		if err != nil {
			writeMemberStoreError(c, err)
			return
		}
		view, err := reservations.MemberTicket(c.Request.Context(), member.ID, c.Param("no"))
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, view)
	})
	api.POST("/reservations/ticket", func(c *gin.Context) {
		limitJSONBody(c)
		var req reservationLookupRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		view, err := reservations.GuestTicket(c.Request.Context(), req)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, view)
	})
}

// registerTicketAdminRoutes は管理画面の発券管理API（/api/admin/tickets）。
func registerTicketAdminRoutes(admin *gin.RouterGroup, reservations *reservationStore) {
	group := admin.Group("/tickets")
	group.GET("", func(c *gin.Context) {
		page, err := strconv.Atoi(c.DefaultQuery("page", "1"))
		if err != nil {
			writeAPIError(c, 400, "ページ番号が正しくありません。")
			return
		}
		items, err := reservations.AdminTickets(c.Request.Context(), c.Query("q"), c.Query("ticketStatus"), c.Query("date"), page)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, items)
	})
	group.POST("/admit", func(c *gin.Context) {
		limitJSONBody(c)
		var req ticketVerifyRequest
		if c.ShouldBindJSON(&req) != nil {
			writeAPIError(c, 400, "QRコードを確認してください。")
			return
		}
		admin := c.MustGet("admin").(adminIdentity)
		result, err := reservations.AdmitTicket(c.Request.Context(), req.Payload, admin.ID)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(200, result)
	})
	group.POST("/verify", func(c *gin.Context) {
		limitJSONBody(c)
		var req ticketVerifyRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		result, err := reservations.VerifyTicket(c.Request.Context(), req.Payload)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, result)
	})
	group.GET("/:no", func(c *gin.Context) {
		view, err := reservations.AdminTicket(c.Request.Context(), c.Param("no"))
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, view)
	})
	group.POST("/:no/issue", func(c *gin.Context) {
		limitJSONBody(c)
		var req ticketIssueRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		adminID := int64(0)
		if identity, ok := c.Get("admin"); ok {
			if value, ok := identity.(adminIdentity); ok {
				adminID = value.ID
			}
		}
		view, err := reservations.AdminIssueTicket(c.Request.Context(), c.Param("no"), adminID, req)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, view)
	})
	group.POST("/:no/void", func(c *gin.Context) {
		limitJSONBody(c)
		var req struct {
			IssueNo string `json:"issueNo"`
			Reason  string `json:"reason"`
		}
		if c.ShouldBindJSON(&req) != nil {
			writeAPIError(c, 400, "取消理由を入力してください。")
			return
		}
		admin, _ := c.MustGet("admin").(adminIdentity)
		view, err := reservations.AdminVoidTicket(c.Request.Context(), c.Param("no"), req.IssueNo, admin.ID, req.Reason)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.JSON(http.StatusOK, view)
	})
}

func writeTicketError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, errTicketChanged):
		writeAPIError(c, 409, "発券状態が変わりました。最新の情報を確認してください。")
	case errors.Is(err, errTicketNotIssuable):
		writeAPIError(c, http.StatusConflict, "この予約はチケットを発券できません。予約状態を確認してください。")
	case errors.Is(err, errTicketVoided):
		writeAPIError(c, http.StatusConflict, "このチケットは取り消されています。劇場窓口にお問い合わせください。")
	case errors.Is(err, errTicketNotFound):
		writeAPIError(c, http.StatusNotFound, "有効な発券がありません。")
	default:
		writeReservationStoreError(c, err)
	}
}

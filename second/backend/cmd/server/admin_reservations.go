package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type reservationAdminSchedule struct {
	ID         int64  `json:"id"`
	MovieID    string `json:"movieId"`
	MovieTitle string `json:"movieTitle"`
	ScreenID   string `json:"screenId"`
	ScreenName string `json:"screenName"`
	StartAt    string `json:"startAt"`
	EndAt      string `json:"endAt"`
}

type reservationAdminScreen struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type adminTicketType struct {
	Code          string `json:"code"`
	Name          string `json:"name"`
	Price         int    `json:"price"`
	RequiredSeats int    `json:"requiredSeats"`
}

type adminPaymentMethod struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

type adminReservationMeta struct {
	Schedules      []reservationAdminSchedule `json:"schedules"`
	Screens        []reservationAdminScreen   `json:"screens"`
	TicketTypes    []adminTicketType          `json:"ticketTypes"`
	PaymentMethods []adminPaymentMethod       `json:"paymentMethods"`
}

type adminSeat struct {
	ID                int64  `json:"id"`
	Code              string `json:"code"`
	Active            bool   `json:"active"`
	ReservationNo     string `json:"reservationNo"`
	ReservationStatus string `json:"reservationStatus"`
}

type adminReservation struct {
	SeatLocked    bool                      `json:"seatLocked"`
	ReservationNo string                    `json:"reservationNo"`
	ScheduleID    int64                     `json:"scheduleId"`
	Status        string                    `json:"status"`
	Customer      reservationCustomer       `json:"customer"`
	MovieTitle    string                    `json:"movieTitle"`
	ScreenName    string                    `json:"screenName"`
	StartAt       string                    `json:"startAt"`
	CreatedAt     string                    `json:"createdAt"`
	PaymentMethod string                    `json:"paymentMethod"`
	PaymentStatus string                    `json:"paymentStatus"`
	Amount        int                       `json:"amount"`
	Seats         []string                  `json:"seats"`
	Tickets       []reservationLookupTicket `json:"tickets,omitempty"`
}

type adminReservationUpdate struct {
	Customer reservationCustomer `json:"customer"`
	Seats    []string            `json:"seats"`
	Status   string              `json:"status"`
}

type adminSeatInput struct {
	ScreenID string `json:"screenId"`
	Code     string `json:"code"`
	Active   bool   `json:"active"`
}

var adminSeatCodePattern = regexp.MustCompile(`^[A-Z][1-9][0-9]?$`)

func (s *reservationStore) migrateReservationSeatHistory(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS reservation_seat_history (
		reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
		seat_code TEXT NOT NULL,
		PRIMARY KEY(reservation_id, seat_code)
	)`); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO reservation_seat_history(reservation_id, seat_code)
		SELECT rd.reservation_id, st.seat_code FROM reservation_seats rs
		JOIN reservation_details rd ON rd.id = rs.reservation_detail_id
		JOIN seats st ON st.id = rs.seat_id`)
	return err
}

func (s *reservationStore) adminReservationSeatCodes(ctx context.Context, id int64) ([]string, error) {
	current, err := s.reservationSeatCodes(ctx, id)
	if err != nil || len(current) > 0 {
		return current, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT seat_code FROM reservation_seat_history WHERE reservation_id = ? ORDER BY seat_code`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []string{}
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			return nil, err
		}
		result = append(result, code)
	}
	return result, rows.Err()
}

func registerReservationAdminRoutes(api *gin.RouterGroup, store *reservationStore) {
	group := api.Group("/reservations")
	group.GET("/meta", func(c *gin.Context) {
		result, err := store.adminMeta(c.Request.Context())
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, result)
	})
	group.GET("/schedules/:id/seats", func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || id <= 0 {
			writeAPIError(c, http.StatusBadRequest, "上映回IDを確認してください。")
			return
		}
		seats, err := store.adminScheduleSeats(c.Request.Context(), id)
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, seats)
	})
	group.GET("", func(c *gin.Context) {
		id := int64(0)
		if value := c.Query("scheduleId"); value != "" {
			var err error
			id, err = strconv.ParseInt(value, 10, 64)
			if err != nil || id <= 0 {
				writeAPIError(c, http.StatusBadRequest, "上映回IDを確認してください。")
				return
			}
		}
		items, err := store.adminReservations(c.Request.Context(), id, c.Query("status"), c.Query("q"))
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, items)
	})
	group.GET("/:no", func(c *gin.Context) {
		item, err := store.adminReservation(c.Request.Context(), c.Param("no"))
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, item)
	})
	group.POST("", func(c *gin.Context) {
		limitJSONBody(c)
		var req reservationCreateRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		result, err := store.Create(c.Request.Context(), req, nil, c.GetHeader("Idempotency-Key"))
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		if result.Replayed {
			c.Header("Idempotency-Replayed", "true")
		}
		c.JSON(http.StatusCreated, result)
	})
	group.PUT("/:no", func(c *gin.Context) {
		limitJSONBody(c)
		var req adminReservationUpdate
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		item, err := store.adminUpdateReservation(c.Request.Context(), c.Param("no"), req)
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, item)
	})
	group.DELETE("/:no", func(c *gin.Context) {
		if err := store.adminCancelReservation(c.Request.Context(), c.Param("no")); err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	})

	seats := api.Group("/seats")
	seats.GET("", func(c *gin.Context) {
		items, err := store.adminScreenSeats(c.Request.Context(), c.Query("screenId"))
		if err != nil {
			writeReservationStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, items)
	})
	seats.POST("", func(c *gin.Context) {
		limitJSONBody(c)
		var req adminSeatInput
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		item, err := store.adminCreateSeat(c.Request.Context(), req)
		if err != nil {
			writeAdminSeatError(c, err)
			return
		}
		c.JSON(http.StatusCreated, item)
	})
	seats.PUT("/:id", func(c *gin.Context) {
		limitJSONBody(c)
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || id <= 0 {
			writeAPIError(c, http.StatusBadRequest, "座席IDを確認してください。")
			return
		}
		var req adminSeatInput
		if err := c.ShouldBindJSON(&req); err != nil {
			writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
			return
		}
		item, err := store.adminUpdateSeat(c.Request.Context(), id, req)
		if err != nil {
			writeAdminSeatError(c, err)
			return
		}
		c.JSON(http.StatusOK, item)
	})
	seats.DELETE("/:id", func(c *gin.Context) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || id <= 0 {
			writeAPIError(c, http.StatusBadRequest, "座席IDを確認してください。")
			return
		}
		if err := store.adminDeleteSeat(c.Request.Context(), id); err != nil {
			writeAdminSeatError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	})
}

func writeAdminSeatError(c *gin.Context, err error) {
	var validation validationError
	switch {
	case errors.As(err, &validation):
		writeAPIError(c, http.StatusBadRequest, validation.Error())
	case errors.Is(err, errSeatNotFound):
		writeAPIError(c, http.StatusNotFound, "座席が見つかりません。")
	case errors.Is(err, errSeatAlreadyReserved):
		writeAPIError(c, http.StatusConflict, "予約に使用された座席は変更・削除できません。")
	case isUniqueConstraintError(err):
		writeAPIError(c, http.StatusConflict, "同じ座席コードが既にあります。")
	default:
		writeAPIError(c, http.StatusInternalServerError, "座席の処理に失敗しました。")
	}
}

func (s *reservationStore) adminMeta(ctx context.Context) (adminReservationMeta, error) {
	result := adminReservationMeta{Schedules: []reservationAdminSchedule{}, Screens: []reservationAdminScreen{}, TicketTypes: []adminTicketType{}, PaymentMethods: []adminPaymentMethod{}}
	rows, err := s.db.QueryContext(ctx, `SELECT sch.id, sch.movie_id, m.title, sch.screen_id, scr.name, sch.start_at, sch.end_at FROM schedules sch JOIN movies m ON m.id = sch.movie_id JOIN screens scr ON scr.id = sch.screen_id ORDER BY sch.start_at, sch.id`)
	if err != nil {
		return result, err
	}
	for rows.Next() {
		var v reservationAdminSchedule
		if err = rows.Scan(&v.ID, &v.MovieID, &v.MovieTitle, &v.ScreenID, &v.ScreenName, &v.StartAt, &v.EndAt); err != nil {
			break
		}
		result.Schedules = append(result.Schedules, v)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		return result, err
	}
	rows, err = s.db.QueryContext(ctx, `SELECT id, name FROM screens ORDER BY id`)
	if err != nil {
		return result, err
	}
	for rows.Next() {
		var v reservationAdminScreen
		if err = rows.Scan(&v.ID, &v.Name); err != nil {
			break
		}
		result.Screens = append(result.Screens, v)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		return result, err
	}
	rows, err = s.db.QueryContext(ctx, `SELECT code, name, price, required_seat_count FROM ticket_types WHERE is_active = 1 ORDER BY display_order, id`)
	if err != nil {
		return result, err
	}
	for rows.Next() {
		var v adminTicketType
		if err = rows.Scan(&v.Code, &v.Name, &v.Price, &v.RequiredSeats); err != nil {
			break
		}
		result.TicketTypes = append(result.TicketTypes, v)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	if err != nil {
		return result, err
	}
	rows, err = s.db.QueryContext(ctx, `SELECT code, name FROM payment_methods WHERE is_active = 1 ORDER BY display_order, id`)
	if err != nil {
		return result, err
	}
	for rows.Next() {
		var v adminPaymentMethod
		if err = rows.Scan(&v.Code, &v.Name); err != nil {
			break
		}
		result.PaymentMethods = append(result.PaymentMethods, v)
	}
	if err == nil {
		err = rows.Err()
	}
	rows.Close()
	return result, err
}

func (s *reservationStore) adminScreenSeats(ctx context.Context, screenID string) ([]adminSeat, error) {
	var err error
	screenID, err = normalizeScreenID(screenID)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, seat_code, is_active FROM seats WHERE screen_id = ? ORDER BY seat_code`, screenID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []adminSeat{}
	for rows.Next() {
		var item adminSeat
		var active int
		if err := rows.Scan(&item.ID, &item.Code, &active); err != nil {
			return nil, err
		}
		item.Active = active == 1
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *reservationStore) adminScheduleSeats(ctx context.Context, scheduleID int64) ([]adminSeat, error) {
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return nil, err
	}
	var screenID string
	if err := s.db.QueryRowContext(ctx, `SELECT screen_id FROM schedules WHERE id = ?`, scheduleID).Scan(&screenID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errShowtimeNotFound
		}
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT st.id, st.seat_code, st.is_active, COALESCE(r.reservation_no, ''), COALESCE(r.status, '')
		FROM seats st LEFT JOIN reservation_seats rs ON rs.seat_id = st.id AND rs.schedule_id = ?
		LEFT JOIN reservation_details rd ON rd.id = rs.reservation_detail_id
		LEFT JOIN reservations r ON r.id = rd.reservation_id AND (r.status IN ('confirmed','used') OR (r.status = 'pending' AND r.seat_hold_expires_at > ?))
		WHERE st.screen_id = ? ORDER BY st.seat_code`, scheduleID, time.Now().UTC().Format(time.RFC3339), screenID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []adminSeat{}
	for rows.Next() {
		var item adminSeat
		var active int
		if err := rows.Scan(&item.ID, &item.Code, &active, &item.ReservationNo, &item.ReservationStatus); err != nil {
			return nil, err
		}
		item.Active = active == 1
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *reservationStore) adminReservations(ctx context.Context, scheduleID int64, status, query string) ([]adminReservation, error) {
	if status != "" && status != "pending" && status != "confirmed" && status != "used" && status != "expired" && status != "cancelled" {
		return nil, validationError("予約状態を確認してください。")
	}
	query = strings.TrimSpace(query)
	if len(query) > 100 {
		return nil, validationError("検索語が長すぎます。")
	}
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT r.reservation_no, r.schedule_id, r.status, r.customer_name, COALESCE(r.customer_name_kana,''), r.customer_email, r.customer_tel, m.title, scr.name, sch.start_at, r.created_at,
		COALESCE(pm.name,''), COALESCE(p.status,''), COALESCE(p.amount,0)
		FROM reservations r JOIN schedules sch ON sch.id = r.schedule_id JOIN movies m ON m.id = sch.movie_id JOIN screens scr ON scr.id = sch.screen_id
		LEFT JOIN payments p ON p.id = (SELECT id FROM payments WHERE reservation_id = r.id ORDER BY id DESC LIMIT 1)
		LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
		WHERE (? = 0 OR r.schedule_id = ?) AND (? = '' OR r.status = ?)
		AND (? = '' OR r.reservation_no LIKE ? OR r.customer_name LIKE ? OR r.customer_email LIKE ?)
		ORDER BY r.created_at DESC, r.id DESC LIMIT 500`, scheduleID, scheduleID, status, status, query, "%"+query+"%", "%"+query+"%", "%"+query+"%")
	if err != nil {
		return nil, err
	}
	items := []adminReservation{}
	ids := []string{}
	for rows.Next() {
		var item adminReservation
		if err := rows.Scan(&item.ReservationNo, &item.ScheduleID, &item.Status, &item.Customer.Name, &item.Customer.NameKana, &item.Customer.Email, &item.Customer.Tel, &item.MovieTitle, &item.ScreenName, &item.StartAt, &item.CreatedAt, &item.PaymentMethod, &item.PaymentStatus, &item.Amount); err != nil {
			rows.Close()
			return nil, err
		}
		item.Seats = []string{}
		items = append(items, item)
		ids = append(ids, item.ReservationNo)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	for i, no := range ids {
		var id int64
		if err := s.db.QueryRowContext(ctx, `SELECT id FROM reservations WHERE reservation_no = ?`, no).Scan(&id); err != nil {
			return nil, err
		}
		seats, err := s.adminReservationSeatCodes(ctx, id)
		if err != nil {
			return nil, err
		}
		items[i].Seats = seats
	}
	return items, nil
}

func (s *reservationStore) adminReservation(ctx context.Context, no string) (adminReservation, error) {
	if !validReservationNo(no) {
		return adminReservation{}, validationError("予約番号を確認してください。")
	}
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return adminReservation{}, err
	}
	var item adminReservation
	var id int64
	err := s.db.QueryRowContext(ctx, `SELECT r.id, r.reservation_no, r.schedule_id, r.status, r.customer_name, COALESCE(r.customer_name_kana,''), r.customer_email, r.customer_tel, m.title, scr.name, sch.start_at, r.created_at,
		COALESCE(pm.name,''), COALESCE(p.status,''), COALESCE(p.amount,0)
		FROM reservations r JOIN schedules sch ON sch.id = r.schedule_id JOIN movies m ON m.id = sch.movie_id JOIN screens scr ON scr.id = sch.screen_id
		LEFT JOIN payments p ON p.id = (SELECT id FROM payments WHERE reservation_id = r.id ORDER BY id DESC LIMIT 1)
		LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id WHERE r.reservation_no = ?`, no).Scan(&id, &item.ReservationNo, &item.ScheduleID, &item.Status, &item.Customer.Name, &item.Customer.NameKana, &item.Customer.Email, &item.Customer.Tel, &item.MovieTitle, &item.ScreenName, &item.StartAt, &item.CreatedAt, &item.PaymentMethod, &item.PaymentStatus, &item.Amount)
	if errors.Is(err, sql.ErrNoRows) {
		return item, errReservationNotFound
	}
	if err != nil {
		return item, err
	}
	item.Seats, err = s.adminReservationSeatCodes(ctx, id)
	if err != nil {
		return item, err
	}
	if err := s.db.QueryRowContext(ctx, seatLockedSQL, id).Scan(&item.SeatLocked); err != nil {
		return item, err
	}
	item.Tickets, err = s.reservationTickets(ctx, id)
	return item, err
}

func validateAdminCustomer(customer reservationCustomer) error {
	if customer.Name == "" || customer.NameKana == "" || exceedsRunes(customer.Name, maxPersonNameRunes) || exceedsRunes(customer.NameKana, maxPersonKanaRunes) || hasControlChars(customer.Name) || hasControlChars(customer.NameKana) {
		return validationError("氏名・かなを確認してください。")
	}
	if !validEmailAddress(customer.Email) || !memberPhonePattern.MatchString(customer.Tel) {
		return validationError("メールアドレス・電話番号を確認してください。")
	}
	return nil
}

const seatLockedSQL = `SELECT EXISTS(SELECT 1 FROM ticket_issues WHERE reservation_id=?1 AND status='active') OR EXISTS(SELECT 1 FROM ticket_admissions WHERE reservation_id=?1)`

func (s *reservationStore) adminUpdateReservation(ctx context.Context, no string, req adminReservationUpdate) (adminReservation, error) {
	if !validReservationNo(no) {
		return adminReservation{}, validationError("予約番号を確認してください。")
	}
	req.Customer.Name = strings.TrimSpace(req.Customer.Name)
	req.Customer.NameKana = strings.TrimSpace(req.Customer.NameKana)
	req.Customer.Email = strings.ToLower(strings.TrimSpace(req.Customer.Email))
	req.Customer.Tel = strings.TrimSpace(req.Customer.Tel)
	if err := validateAdminCustomer(req.Customer); err != nil {
		return adminReservation{}, err
	}
	var id, scheduleID int64
	var oldStatus, screenID string
	err := s.db.QueryRowContext(ctx, `SELECT r.id, r.schedule_id, r.status, sch.screen_id FROM reservations r JOIN schedules sch ON sch.id = r.schedule_id WHERE r.reservation_no = ?`, no).Scan(&id, &scheduleID, &oldStatus, &screenID)
	if errors.Is(err, sql.ErrNoRows) {
		return adminReservation{}, errReservationNotFound
	}
	if err != nil {
		return adminReservation{}, err
	}
	unlock := s.lockSchedule(scheduleID)
	defer unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return adminReservation{}, err
	}
	defer tx.Rollback()
	now := time.Now().UTC().Format(time.RFC3339)
	if err := expireStaleSeatHoldsTx(ctx, tx, now); err != nil {
		return adminReservation{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT status FROM reservations WHERE id = ?`, id).Scan(&oldStatus); err != nil {
		return adminReservation{}, err
	}
	newStatus := req.Status
	if newStatus == "" {
		newStatus = oldStatus
	}
	if newStatus != oldStatus && !(oldStatus == "pending" && newStatus == "confirmed") {
		return adminReservation{}, validationError("この予約状態には変更できません。")
	}
	if req.Seats != nil {
		var locked bool
		if err := tx.QueryRowContext(ctx, seatLockedSQL, id).Scan(&locked); err != nil {
			return adminReservation{}, err
		}
		if locked {
			return adminReservation{}, validationError("発券済みのため座席を変更できません。先に発券を取り消してください。")
		}
		if oldStatus != "pending" && oldStatus != "confirmed" {
			return adminReservation{}, validationError("この予約の座席は変更できません。")
		}
		var required int
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(SUM(rd.quantity * tt.required_seat_count), 0) FROM reservation_details rd JOIN ticket_types tt ON tt.id = rd.ticket_type_id WHERE rd.reservation_id = ?`, id).Scan(&required); err != nil {
			return adminReservation{}, err
		}
		if len(req.Seats) != required {
			return adminReservation{}, validationError(fmt.Sprintf("座席を%d席選択してください。", required))
		}
		selected := make([]resolvedSeat, 0, len(req.Seats))
		seen := map[string]bool{}
		for _, code := range req.Seats {
			code = strings.ToUpper(strings.TrimSpace(code))
			if !adminSeatCodePattern.MatchString(code) || seen[code] {
				return adminReservation{}, validationError("座席コードが正しくありません。")
			}
			seen[code] = true
			var seat resolvedSeat
			if err := tx.QueryRowContext(ctx, `SELECT id, seat_code FROM seats WHERE screen_id = ? AND seat_code = ? AND is_active = 1`, screenID, code).Scan(&seat.id, &seat.code); err != nil {
				if errors.Is(err, sql.ErrNoRows) {
					return adminReservation{}, errSeatNotFound
				}
				return adminReservation{}, err
			}
			selected = append(selected, seat)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM reservation_seats WHERE reservation_detail_id IN (SELECT id FROM reservation_details WHERE reservation_id = ?)`, id); err != nil {
			return adminReservation{}, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM reservation_seat_history WHERE reservation_id = ?`, id); err != nil {
			return adminReservation{}, err
		}
		if err := ensureSeatsAvailable(ctx, tx, scheduleID, selected, now); err != nil {
			return adminReservation{}, err
		}
		rows, err := tx.QueryContext(ctx, `SELECT rd.id, rd.quantity * tt.required_seat_count FROM reservation_details rd JOIN ticket_types tt ON tt.id = rd.ticket_type_id WHERE rd.reservation_id = ? ORDER BY rd.id`, id)
		if err != nil {
			return adminReservation{}, err
		}
		type detail struct {
			id    int64
			seats int
		}
		details := []detail{}
		for rows.Next() {
			var d detail
			if err := rows.Scan(&d.id, &d.seats); err != nil {
				rows.Close()
				return adminReservation{}, err
			}
			details = append(details, d)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return adminReservation{}, err
		}
		rows.Close()
		index := 0
		for _, d := range details {
			for j := 0; j < d.seats; j++ {
				_, err := tx.ExecContext(ctx, `INSERT INTO reservation_seats(reservation_detail_id,schedule_id,seat_id,created_at) VALUES(?,?,?,?)`, d.id, scheduleID, selected[index].id, now)
				if err != nil {
					if isUniqueConstraintError(err) {
						return adminReservation{}, errSeatAlreadyReserved
					}
					return adminReservation{}, err
				}
				if _, err := tx.ExecContext(ctx, `INSERT INTO reservation_seat_history(reservation_id,seat_code) VALUES(?,?)`, id, selected[index].code); err != nil {
					return adminReservation{}, err
				}
				index++
			}
		}
	}
	if oldStatus == "pending" && newStatus == "confirmed" {
		if _, err := tx.ExecContext(ctx, `UPDATE payments SET status = 'paid', paid_at = ?, updated_at = ? WHERE reservation_id = ? AND status = 'unpaid'`, now, now, id); err != nil {
			return adminReservation{}, err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE reservations SET customer_name=?, customer_name_kana=?, customer_email=?, customer_tel=?, status=?, seat_hold_expires_at=CASE WHEN ?='confirmed' AND status='pending' THEN NULL ELSE seat_hold_expires_at END, updated_at=? WHERE id=?`, req.Customer.Name, req.Customer.NameKana, req.Customer.Email, req.Customer.Tel, newStatus, newStatus, now, id)
	if err != nil {
		return adminReservation{}, err
	}
	if err := tx.Commit(); err != nil {
		return adminReservation{}, err
	}
	return s.adminReservation(ctx, no)
}

func (s *reservationStore) adminCancelReservation(ctx context.Context, no string) error {
	if !validReservationNo(no) {
		return validationError("予約番号を確認してください。")
	}
	var id, scheduleID int64
	err := s.db.QueryRowContext(ctx, `SELECT id, schedule_id FROM reservations WHERE reservation_no = ?`, no).Scan(&id, &scheduleID)
	if errors.Is(err, sql.ErrNoRows) {
		return errReservationNotFound
	}
	if err != nil {
		return err
	}
	unlock := s.lockSchedule(scheduleID)
	defer unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().UTC().Format(time.RFC3339)
	if err := expireStaleSeatHoldsTx(ctx, tx, now); err != nil {
		return err
	}
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM reservations WHERE id = ?`, id).Scan(&status); err != nil {
		return err
	}
	var admitted bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ticket_admissions WHERE reservation_id=?)`, id).Scan(&admitted); err != nil {
		return err
	}
	if admitted {
		return validationError("入場済みの座席があるため取り消せません。")
	}
	if status != "pending" && status != "confirmed" {
		return validationError("この予約は取り消せません。")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM reservation_seats WHERE reservation_detail_id IN (SELECT id FROM reservation_details WHERE reservation_id = ?)`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE payments SET status='cancelled', updated_at=? WHERE reservation_id=? AND status='unpaid'`, now, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE reservations SET status='cancelled', seat_hold_expires_at=NULL, updated_at=? WHERE id=?`, now, id); err != nil {
		return err
	}
	return tx.Commit()
}

func validateAdminSeatInput(req adminSeatInput) (adminSeatInput, error) {
	var err error
	req.ScreenID, err = normalizeScreenID(req.ScreenID)
	if err != nil {
		return req, err
	}
	req.Code = strings.ToUpper(strings.TrimSpace(req.Code))
	if !adminSeatCodePattern.MatchString(req.Code) {
		return req, validationError("座席コードは A1 形式で入力してください。")
	}
	return req, nil
}

func (s *reservationStore) adminCreateSeat(ctx context.Context, req adminSeatInput) (adminSeat, error) {
	req, err := validateAdminSeatInput(req)
	if err != nil {
		return adminSeat{}, err
	}
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT 1 FROM screens WHERE id=?`, req.ScreenID).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return adminSeat{}, validationError("スクリーンが見つかりません。")
		}
		return adminSeat{}, err
	}
	active := 0
	if req.Active {
		active = 1
	}
	now := time.Now().UTC().Format(time.RFC3339)
	result, err := s.db.ExecContext(ctx, `INSERT INTO seats(screen_id,seat_code,is_active,created_at,updated_at) VALUES(?,?,?,?,?)`, req.ScreenID, req.Code, active, now, now)
	if err != nil {
		return adminSeat{}, err
	}
	id, err := result.LastInsertId()
	if err != nil {
		return adminSeat{}, err
	}
	return adminSeat{ID: id, Code: req.Code, Active: req.Active}, nil
}

func (s *reservationStore) adminUpdateSeat(ctx context.Context, id int64, req adminSeatInput) (adminSeat, error) {
	req, err := validateAdminSeatInput(req)
	if err != nil {
		return adminSeat{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return adminSeat{}, err
	}
	defer tx.Rollback()
	var oldScreen, oldCode string
	var oldActive int
	err = tx.QueryRowContext(ctx, `SELECT screen_id,seat_code,is_active FROM seats WHERE id=?`, id).Scan(&oldScreen, &oldCode, &oldActive)
	if errors.Is(err, sql.ErrNoRows) {
		return adminSeat{}, errSeatNotFound
	}
	if err != nil {
		return adminSeat{}, err
	}
	if req.ScreenID != oldScreen {
		return adminSeat{}, validationError("座席のスクリーンは変更できません。")
	}
	if req.Code != oldCode {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM reservation_seats WHERE seat_id=?`, id).Scan(&count); err != nil {
			return adminSeat{}, err
		}
		if count > 0 {
			return adminSeat{}, errSeatAlreadyReserved
		}
	}
	if !req.Active && oldActive == 1 {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM reservation_seats rs
			JOIN schedules sch ON sch.id = rs.schedule_id
			JOIN reservation_details rd ON rd.id = rs.reservation_detail_id
			JOIN reservations r ON r.id = rd.reservation_id
			WHERE rs.seat_id = ? AND substr(sch.start_at,1,10) >= ?
			AND (r.status IN ('confirmed','used') OR (r.status='pending' AND r.seat_hold_expires_at > ?))`,
			id, time.Now().Format("2006-01-02"), time.Now().UTC().Format(time.RFC3339)).Scan(&count); err != nil {
			return adminSeat{}, err
		}
		if count > 0 {
			return adminSeat{}, errSeatAlreadyReserved
		}
	}
	active := 0
	if req.Active {
		active = 1
	}
	_, err = tx.ExecContext(ctx, `UPDATE seats SET seat_code=?,is_active=?,updated_at=? WHERE id=?`, req.Code, active, time.Now().UTC().Format(time.RFC3339), id)
	if err != nil {
		return adminSeat{}, err
	}
	if err := tx.Commit(); err != nil {
		return adminSeat{}, err
	}
	return adminSeat{ID: id, Code: req.Code, Active: req.Active}, nil
}

func (s *reservationStore) adminDeleteSeat(ctx context.Context, id int64) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM seats WHERE id=? AND NOT EXISTS (SELECT 1 FROM reservation_seats WHERE seat_id=?)`, id, id)
	if err != nil {
		return err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 1 {
		return nil
	}
	var exists int
	err = s.db.QueryRowContext(ctx, `SELECT 1 FROM seats WHERE id=?`, id).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return errSeatNotFound
	}
	if err != nil {
		return err
	}
	return errSeatAlreadyReserved
}

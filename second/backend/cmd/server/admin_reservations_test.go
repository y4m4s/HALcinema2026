package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestAdminReservationUpdateAndCancel(t *testing.T) {
	store, db := newTestReservationStore(t)
	ctx := context.Background()
	scheduleID := testScheduleID(t, db)
	free := firstFreeSeats(t, db, scheduleID, 2)
	req := reservationCreateRequest{
		MovieID: "1", Screen: "1", Start: "17:00", End: "19:26", Date: testShowDate,
		Seats: free[:1], Tickets: map[string]int{"adult": 1}, PaymentMethod: "credit",
		Customer: reservationCustomer{Name: "管理テスト", NameKana: "かんりてすと", Email: "admin-test@example.com", Tel: "09012345678"},
	}
	created, err := store.Create(ctx, req, nil, "admin-create-test-0001")
	if err != nil {
		t.Fatal(err)
	}
	item, err := store.adminReservation(ctx, created.ReservationID)
	if err != nil || len(item.Seats) != 1 || item.Seats[0] != free[0] {
		t.Fatalf("detail: %+v, %v", item, err)
	}
	_, err = store.adminUpdateReservation(ctx, created.ReservationID, adminReservationUpdate{Customer: req.Customer, Status: "used"})
	var validation validationError
	if !errors.As(err, &validation) {
		t.Fatalf("marking attendance must be rejected: %v", err)
	}
	item, err = store.adminReservation(ctx, created.ReservationID)
	if err != nil || item.Status != "confirmed" {
		t.Fatalf("rejected attendance update changed reservation: %+v, %v", item, err)
	}
	occupied, err := store.adminScheduleSeats(ctx, item.ScheduleID)
	if err != nil {
		t.Fatal(err)
	}
	conflictCode := ""
	for _, seat := range occupied {
		if seat.ReservationNo != "" && seat.ReservationNo != created.ReservationID {
			conflictCode = seat.Code
			break
		}
	}
	if conflictCode == "" {
		t.Fatal("seeded occupied seat not found")
	}
	_, err = store.adminUpdateReservation(ctx, created.ReservationID, adminReservationUpdate{Customer: req.Customer, Seats: []string{conflictCode}, Status: "confirmed"})
	if !errors.Is(err, errSeatAlreadyReserved) {
		t.Fatalf("conflicting edit = %v", err)
	}
	item, err = store.adminReservation(ctx, created.ReservationID)
	if err != nil || len(item.Seats) != 1 || item.Seats[0] != free[0] {
		t.Fatalf("rollback after conflict: %+v, %v", item, err)
	}
	updated, err := store.adminUpdateReservation(ctx, created.ReservationID, adminReservationUpdate{
		Customer: reservationCustomer{Name: "変更後", NameKana: "へんこうご", Email: "changed@example.com", Tel: "09012345678"},
		Seats:    free[1:], Status: "confirmed",
	})
	if err != nil || updated.Customer.Name != "変更後" || len(updated.Seats) != 1 || updated.Seats[0] != free[1] {
		t.Fatalf("update: %+v, %v", updated, err)
	}
	availability, err := store.Availability(ctx, req)
	if err != nil || containsString(availability.ReservedSeats, free[0]) || !containsString(availability.ReservedSeats, free[1]) {
		t.Fatalf("availability: %+v, %v", availability, err)
	}
	if err := store.adminCancelReservation(ctx, created.ReservationID); err != nil {
		t.Fatal(err)
	}
	item, err = store.adminReservation(ctx, created.ReservationID)
	if err != nil || item.Status != "cancelled" || len(item.Seats) != 1 || item.Seats[0] != free[1] {
		t.Fatalf("cancelled: %+v, %v", item, err)
	}
	availability, err = store.Availability(ctx, req)
	if err != nil || containsString(availability.ReservedSeats, free[1]) {
		t.Fatalf("released: %+v, %v", availability, err)
	}
	if err := store.adminCancelReservation(ctx, created.ReservationID); err == nil {
		t.Fatal("second cancellation must fail")
	}
}

func TestAdminSeatCRUD(t *testing.T) {
	store, _ := newTestReservationStore(t)
	ctx := context.Background()
	seat, err := store.adminCreateSeat(ctx, adminSeatInput{ScreenID: "SCR001", Code: "Z99", Active: true})
	if err != nil || seat.Code != "Z99" {
		t.Fatalf("create: %+v, %v", seat, err)
	}
	if _, err := store.adminCreateSeat(ctx, adminSeatInput{ScreenID: "SCR001", Code: "Z99", Active: true}); err == nil {
		t.Fatal("duplicate seat must fail")
	}
	seat, err = store.adminUpdateSeat(ctx, seat.ID, adminSeatInput{ScreenID: "SCR001", Code: "Z98", Active: false})
	if err != nil || seat.Code != "Z98" || seat.Active {
		t.Fatalf("update: %+v, %v", seat, err)
	}
	items, err := store.adminScreenSeats(ctx, "SCR001")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, item := range items {
		if item.ID == seat.ID && item.Code == "Z98" && !item.Active {
			found = true
		}
	}
	if !found {
		t.Fatal("updated seat missing from list")
	}
	if err := store.adminDeleteSeat(ctx, seat.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.adminDeleteSeat(ctx, seat.ID); !errors.Is(err, errSeatNotFound) {
		t.Fatalf("second delete = %v", err)
	}
}

func TestAdminSeatChangesReachPurchaseAvailability(t *testing.T) {
	store, _ := newTestReservationStore(t)
	ctx := context.Background()
	req := reservationCreateRequest{
		MovieID: "1", Screen: "1", Start: "17:00", End: "19:26", Date: testShowDate,
	}
	seat, err := store.adminCreateSeat(ctx, adminSeatInput{ScreenID: "SCR001", Code: "Z99", Active: true})
	if err != nil {
		t.Fatal(err)
	}
	assertActive := func(want bool) {
		t.Helper()
		availability, err := store.Availability(ctx, req)
		if err != nil {
			t.Fatal(err)
		}
		if got := containsString(availability.ActiveSeats, seat.Code); got != want {
			t.Fatalf("active seat %s = %v, want %v", seat.Code, got, want)
		}
		if containsString(availability.ReservedSeats, seat.Code) {
			t.Fatal("unreserved seat must not be reported as reserved")
		}
	}
	assertActive(true)
	if _, err := store.adminUpdateSeat(ctx, seat.ID, adminSeatInput{ScreenID: "SCR001", Code: seat.Code, Active: false}); err != nil {
		t.Fatal(err)
	}
	assertActive(false)
	if _, err := store.adminUpdateSeat(ctx, seat.ID, adminSeatInput{ScreenID: "SCR001", Code: seat.Code, Active: true}); err != nil {
		t.Fatal(err)
	}
	assertActive(true)
	if err := store.adminDeleteSeat(ctx, seat.ID); err != nil {
		t.Fatal(err)
	}
	assertActive(false)
}

func TestAdminSeatHistoryMigration(t *testing.T) {
	_, db := newTestReservationStore(t)
	if _, err := db.Exec(`DROP TABLE reservation_seat_history`); err != nil {
		t.Fatal(err)
	}
	if _, err := newReservationStore(db); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM reservation_seat_history`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count == 0 {
		t.Fatal("existing seat assignments were not preserved")
	}
}

func TestAdminReservationRoutes(t *testing.T) {
	store, db := newTestReservationStore(t)
	router := gin.New()
	registerReservationAdminRoutes(router.Group("/api/admin"), store)
	for _, path := range []string{
		"/api/admin/reservations/meta",
		"/api/admin/reservations",
		"/api/admin/reservations/schedules/" + testScheduleID(t, db) + "/seats",
		"/api/admin/seats?screenId=SCR001",
	} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("GET %s = %d: %s", path, response.Code, response.Body.String())
		}
	}
}

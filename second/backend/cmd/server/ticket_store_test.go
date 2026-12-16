package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func createTicketTestReservation(t *testing.T, store *reservationStore, key string) reservationLookupRequest {
	t.Helper()
	db := store.db
	req := reservationCreateRequest{
		MovieID: "1", Screen: "1", Start: "17:00", End: "19:26", Date: testShowDate,
		Seats: firstFreeSeats(t, db, testScheduleID(t, db), 1), Tickets: map[string]int{"adult": 1}, PaymentMethod: "credit",
		Customer: reservationCustomer{Name: "発券テスト", NameKana: "はっけんてすと", Email: "ticket@example.com", Tel: "09011112222"},
	}
	created, err := store.Create(context.Background(), req, nil, key)
	if err != nil {
		t.Fatal(err)
	}
	return reservationLookupRequest{ReservationID: created.ReservationID, Email: req.Customer.Email, Tel: req.Customer.Tel}
}

func TestTicketIssueReissueAndVerify(t *testing.T) {
	store, _ := newTestReservationStore(t)
	ctx := context.Background()
	lookup := createTicketTestReservation(t, store, "ticket-test-0000001")

	first, err := store.GuestTicket(ctx, lookup)
	if err != nil || first.Issue == nil || first.Issue.IssueType != "issue" || !strings.HasPrefix(first.Issue.QRPayload, ticketQRPrefix+":T") {
		t.Fatalf("first issue: %+v, %v", first.Issue, err)
	}
	again, err := store.GuestTicket(ctx, lookup)
	if err != nil || again.Issue.QRPayload != first.Issue.QRPayload {
		t.Fatalf("viewing again must not reissue: %+v, %v", again.Issue, err)
	}
	if _, err := store.GuestTicket(ctx, reservationLookupRequest{ReservationID: lookup.ReservationID, Email: "other@example.com", Tel: lookup.Tel}); !errors.Is(err, errReservationNotFound) {
		t.Fatalf("wrong email must be rejected: %v", err)
	}

	if result, err := store.VerifyTicket(ctx, first.Issue.QRPayload); err != nil || !result.Valid {
		t.Fatalf("verify first: %+v, %v", result, err)
	}
	if result, _ := store.VerifyTicket(ctx, first.Issue.QRPayload+"x"); result.Valid {
		t.Fatal("tampered payload must be invalid")
	}

	var validation validationError
	if _, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ""); !errors.As(err, &validation) {
		t.Fatalf("reissue without reason must be rejected: %v", err)
	}
	reissued, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, "紛失のため")
	if err != nil || reissued.Issue == nil || reissued.Issue.IssueType != "reissue" || len(reissued.History) != 2 {
		t.Fatalf("reissue: %+v, %v", reissued, err)
	}
	if result, _ := store.VerifyTicket(ctx, first.Issue.QRPayload); result.Valid {
		t.Fatal("old QR must be invalid after reissue")
	}
	if result, _ := store.VerifyTicket(ctx, reissued.Issue.QRPayload); !result.Valid {
		t.Fatal("new QR must be valid")
	}

	customer, err := store.GuestTicket(ctx, lookup)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(customer)
	if err != nil || strings.Contains(string(raw), "issuedBy") || strings.Contains(string(raw), "reason") || strings.Contains(string(raw), "history") {
		t.Fatal("customer response includes internal metadata")
	}
	r, err := store.adminReservation(ctx, lookup.ReservationID)
	if err != nil || !r.SeatLocked {
		t.Fatalf("seat lock: %v", err)
	}
	if _, err := store.adminUpdateReservation(ctx, lookup.ReservationID, adminReservationUpdate{Customer: r.Customer, Seats: r.Seats}); err == nil || !strings.Contains(err.Error(), "発券済み") {
		t.Fatalf("seat update: %v", err)
	}
	list, err := store.AdminTickets(ctx, lookup.ReservationID, "reissued")
	if err != nil || len(list) != 1 || list[0].IssueCount != 2 {
		t.Fatalf("admin list: %+v, %v", list, err)
	}

	voided, err := store.AdminVoidTicket(ctx, lookup.ReservationID, reissued.Issue.IssueNo, 1, "誤発券")
	if err != nil || voided.Issue != nil || voided.History[0].VoidReason != "誤発券" || voided.History[0].VoidedBy == "" {
		t.Fatalf("void: %+v, %v", voided.Issue, err)
	}
	if _, err := store.AdminVoidTicket(ctx, lookup.ReservationID, reissued.Issue.IssueNo, 1, "誤発券"); !errors.Is(err, errTicketNotFound) {
		t.Fatalf("void twice: %v", err)
	}
	if result, _ := store.VerifyTicket(ctx, reissued.Issue.QRPayload); result.Valid {
		t.Fatal("voided QR must be invalid")
	}
	if _, err := store.GuestTicket(ctx, lookup); !errors.Is(err, errTicketVoided) {
		t.Fatalf("customer must not revive a voided ticket: %v", err)
	}
	if _, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ""); !errors.As(err, &validation) {
		t.Fatalf("reissue after void without reason must be rejected: %v", err)
	}
	afterVoid, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, "取消後の再発券")
	if err != nil || afterVoid.Issue == nil || afterVoid.Issue.IssueType != "reissue" {
		t.Fatalf("reissue after void: %+v, %v", afterVoid.Issue, err)
	}

	if err := store.adminCancelReservation(ctx, lookup.ReservationID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GuestTicket(ctx, lookup); !errors.Is(err, errTicketNotIssuable) {
		t.Fatalf("cancelled reservation must not be issued: %v", err)
	}
}

func TestTicketIssueRejectsCancelledReservationInsideTransaction(t *testing.T) {
	store, db := newTestReservationStore(t)
	ctx := context.Background()
	lookup := createTicketTestReservation(t, store, "ticket-test-0000002")
	id, err := store.reservationIDByNo(ctx, lookup.ReservationID)
	if err != nil {
		t.Fatal(err)
	}
	// 事前確認の後に取り消された状況を再現するため、状態だけ直接変える。
	if _, err := db.Exec(`UPDATE reservations SET status = 'cancelled' WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := store.issueTicket(ctx, id, ticketChannelGuest, 0, "", false); !errors.Is(err, errTicketNotIssuable) {
		t.Fatalf("issue for cancelled reservation = %v", err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM ticket_issues WHERE reservation_id = ?`, id).Scan(&count); err != nil || count != 0 {
		t.Fatalf("ticket rows = %d, %v", count, err)
	}
}

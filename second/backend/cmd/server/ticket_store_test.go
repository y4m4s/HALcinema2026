package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func createTicketTestReservation(t *testing.T, store *reservationStore, key string) reservationLookupRequest {
	t.Helper()
	return createSeatReservation(t, store, key, 1)
}
func createSeatReservation(t *testing.T, store *reservationStore, key string, count int) reservationLookupRequest {
	return createTicketWithTypes(t, store, key, count, map[string]int{"adult": count})
}

func createTicketWithTypes(t *testing.T, store *reservationStore, key string, count int, types map[string]int) reservationLookupRequest {
	t.Helper()
	store.bookingNow = func() time.Time { return time.Date(2026, 5, 15, 7, 45, 0, 0, time.UTC) }
	db := store.db
	req := reservationCreateRequest{
		MovieID: "1", Screen: "1", Start: "17:00", End: "19:26", Date: testShowDate,
		Seats: firstFreeSeats(t, db, testScheduleID(t, db), count), Tickets: types, PaymentMethod: "credit",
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
	if _, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ticketIssueRequest{}); !errors.As(err, &validation) {
		t.Fatalf("reissue without reason must be rejected: %v", err)
	}
	reissued, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ticketIssueRequest{Reason: "紛失のため", ExpectedIssueNo: first.Issue.IssueNo, Seats: first.Seats})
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
	list, err := store.AdminTickets(ctx, lookup.ReservationID, "reissued", testShowDate, 1)
	if err != nil || list.Total != 1 || len(list.Items) != 1 || list.Items[0].IssueCount != 2 {
		t.Fatalf("admin list: %+v, %v", list, err)
	}

	voided, err := store.AdminVoidTicket(ctx, lookup.ReservationID, reissued.Issue.IssueNo, 1, "誤発券")
	if err != nil || voided.Issue != nil || voided.History[0].VoidReason != "誤発券" || voided.History[0].VoidedBy == "" {
		t.Fatalf("void: %+v, %v", voided.Issue, err)
	}
	// 取り消した予約は「未発券」と区別し、券面の発券番号（再発券前の番号も含む）で探せる。
	for _, issueNo := range []string{first.Issue.IssueNo, reissued.Issue.IssueNo} {
		list, err := store.AdminTickets(ctx, issueNo, "voided", testShowDate, 1)
		if err != nil || list.Total != 1 || list.Items[0].ReservationNo != lookup.ReservationID || list.Items[0].TicketStatus != "voided" {
			t.Fatalf("voided list by %s: %+v, %v", issueNo, list, err)
		}
	}
	if list, err := store.AdminTickets(ctx, lookup.ReservationID, "none", testShowDate, 1); err != nil || list.Total != 0 {
		t.Fatalf("voided ticket must not be listed as not issued: %+v, %v", list, err)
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
	if _, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ticketIssueRequest{}); !errors.As(err, &validation) {
		t.Fatalf("reissue after void without reason must be rejected: %v", err)
	}
	afterVoid, err := store.AdminIssueTicket(ctx, lookup.ReservationID, 0, ticketIssueRequest{Reason: "取消後の再発券", ExpectedIssueNo: reissued.Issue.IssueNo})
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
	if _, err := store.issueTicket(ctx, id, ticketChannelGuest, 0, nil); !errors.Is(err, errTicketNotIssuable) {
		t.Fatalf("issue for cancelled reservation = %v", err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM ticket_issues WHERE reservation_id = ?`, id).Scan(&count); err != nil || count != 0 {
		t.Fatalf("ticket rows = %d, %v", count, err)
	}
}

func TestTicketSeatAdmission(t *testing.T) {
	s, db := newTestReservationStore(t)
	ctx := context.Background()
	req := createSeatReservation(t, s, "ticket-test-0000003", 2)
	v, err := s.GuestTicket(ctx, req)
	if err != nil || len(v.SeatQR) != 2 || v.Issue.QRPayload != "" {
		t.Fatalf("multi: %v", err)
	}
	a, b := v.SeatQR[v.Seats[0]], v.SeatQR[v.Seats[1]]
	if a == b {
		t.Fatal("shared qr")
	}
	check := func(code string, valid bool) {
		t.Helper()
		r, err := s.VerifyTicket(ctx, code)
		if err != nil || r.Valid != valid {
			t.Fatalf("verify %+v %v", r, err)
		}
	}
	now := s.bookingNow
	s.bookingNow = func() time.Time { return now().Add(4 * time.Hour) }
	check(a, false)
	s.bookingNow = func() time.Time { return now().Add(-24 * time.Hour) }
	check(a, false)
	s.bookingNow = now
	id := testScheduleID(t, db)
	for _, status := range []string{"cancelled", "published"} {
		if _, err := db.Exec("UPDATE schedules SET status=? WHERE id=?", status, id); err != nil {
			t.Fatal(err)
		}
		check(a, status == "published")
	}
	admit := func(code string, valid bool) {
		t.Helper()
		r, err := s.AdmitTicket(ctx, code, 1)
		if err != nil || r.Valid != valid {
			t.Fatalf("admit %+v %v", r, err)
		}
	}
	if r, err := s.AdmitTicket(ctx, a, 1); err != nil || !r.Valid || !r.Ticket.Admitted[v.Seats[0]] || r.Ticket.Status != "confirmed" {
		t.Fatalf("first entry: %+v %v", r, err)
	}
	admit(a, false)
	check(b, true)
	if err := s.adminCancelReservation(ctx, req.ReservationID); err == nil {
		t.Fatal("cancel after admission")
	}
	next, err := s.AdminIssueTicket(ctx, req.ReservationID, 1, ticketIssueRequest{Reason: "紛失", ExpectedIssueNo: v.Issue.IssueNo, Seats: v.Seats[1:]})
	if err != nil {
		t.Fatal(err)
	}
	check(b, false)
	check(a, false)
	if r, err := s.AdmitTicket(ctx, next.SeatQR[v.Seats[1]], 1); err != nil || !r.Valid || r.Ticket.Status != "used" || len(r.Ticket.Admitted) != 2 {
		t.Fatalf("last entry: %+v %v", r, err)
	}
	final, err := s.AdminTicket(ctx, req.ReservationID)
	if err != nil || final.Status != "used" {
		t.Fatalf("status %s %v", final.Status, err)
	}
}

func TestTicketPages(t *testing.T) {
	s, db := newTestReservationStore(t)
	ctx := context.Background()
	_, err := db.Exec(`WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<205)
 INSERT INTO reservations(schedule_id,customer_name,customer_email,customer_tel,status)
 SELECT ?,'ページ試験','page@example.com','09011112222','confirmed' FROM nums`, testScheduleID(t, db))
	if err != nil {
		t.Fatal(err)
	}
	page, err := s.AdminTickets(ctx, "ページ試験", "none", testShowDate, 11)
	if err != nil || page.Total != 205 || page.Pages != 11 || len(page.Items) != 5 {
		t.Fatalf("page %d/%d total=%d rows=%d: %v", page.Page, page.Pages, page.Total, len(page.Items), err)
	}
	empty, err := s.AdminTickets(ctx, "ページ試験", "none", "2026-05-16", 1)
	if err != nil || empty.Total != 0 {
		t.Fatal("date filter", err)
	}
}

func TestTicketSelectiveReissue(t *testing.T) {
	s, _ := newTestReservationStore(t)
	ctx := context.Background()
	r := createTicketWithTypes(t, s, "ticket-select-00004", 3, map[string]int{"adult": 2, "student": 1})
	initial, err := s.GuestTicket(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	a, b, c := initial.Seats[0], initial.Seats[1], initial.Seats[2]
	if initial.SeatTypes[a] == initial.SeatTypes[b] && initial.SeatTypes[b] == initial.SeatTypes[c] {
		t.Fatal("mixed ticket types lost")
	}
	req := ticketIssueRequest{Reason: "紛失", ExpectedIssueNo: initial.Issue.IssueNo, Seats: []string{b}}
	next, err := s.AdminIssueTicket(ctx, r.ReservationID, 1, req)
	if err != nil || next.SeatQR[a] != initial.SeatQR[a] || next.SeatQR[b] == initial.SeatQR[b] || next.SeatTypes[a] == "" {
		t.Fatalf("seat change: %v", err)
	}
	if _, err = s.AdminIssueTicket(ctx, r.ReservationID, 2, req); !errors.Is(err, errTicketChanged) {
		t.Fatal("stale reissue", err)
	}
	req.ExpectedIssueNo = next.Issue.IssueNo
	req.Seats = []string{c}
	latest, err := s.AdminIssueTicket(ctx, r.ReservationID, 2, req)
	if err != nil || latest.SeatQR[a] != initial.SeatQR[a] || latest.SeatQR[b] != next.SeatQR[b] || !latest.SeatReissued[b] || latest.SeatReissued[a] {
		t.Fatal("carry", err)
	}
	if old, err := s.VerifyTicket(ctx, initial.SeatQR[b]); err != nil || old.Valid {
		t.Fatal("old qr", err)
	}
	now := s.bookingNow()
	s.bookingNow = func() time.Time { return now.Add(-time.Second) }
	if early, err := s.VerifyTicket(ctx, initial.SeatQR[a]); err != nil || early.Valid {
		t.Fatal("too early", err)
	}
	s.bookingNow = func() time.Time { return now }
	if entry, err := s.AdmitTicket(ctx, initial.SeatQR[a], 1); err != nil || !entry.Valid {
		t.Fatal("unchanged qr", err)
	}
	req.ExpectedIssueNo = latest.Issue.IssueNo
	req.Seats = []string{a}
	if _, err := s.AdminIssueTicket(ctx, r.ReservationID, 1, req); err == nil {
		t.Fatal("used seat reissued")
	}
	s.bookingNow = func() time.Time { return now.Add(4 * time.Hour) }
	if expired, err := s.GuestTicket(ctx, r); !errors.Is(err, errTicketNotIssuable) || len(expired.SeatQR) > 0 {
		t.Fatal("expired qr", err)
	}
}

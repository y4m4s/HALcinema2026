package main

import (
	"context"
	"errors"
	"strconv"
	"testing"
)

func TestAdmissionCorrectionAndHistory(t *testing.T) {
	s, _ := newTestReservationStore(t)
	ctx := context.Background()
	r := createSeatReservation(t, s, "entry-test-12345", 2)
	ticket, err := s.GuestTicket(ctx, r)
	if err != nil {
		t.Fatal(err)
	}
	a, b := ticket.SeatQR[ticket.Seats[0]], ticket.SeatQR[ticket.Seats[1]]
	admit := func(qr string) {
		t.Helper()
		result, err := s.AdmitTicket(ctx, qr, 1)
		if err != nil || !result.Valid {
			t.Fatalf("admission: %+v %v", result, err)
		}
	}
	report := func() (admissionShowing, []admissionEvent) {
		t.Helper()
		data, err := s.admissions(ctx, testShowDate)
		if err != nil {
			t.Fatal(err)
		}
		for _, show := range data.Showings {
			if strconv.FormatInt(show.ID, 10) == testScheduleID(t, s.db) {
				return show, data.History
			}
		}
		t.Fatal("showing missing")
		return admissionShowing{}, nil
	}
	before, _ := report()
	admit(a)
	partial, _ := report()
	if partial.Admitted != before.Admitted+1 || partial.Reserved != before.Reserved {
		t.Fatal("partial entry")
	}
	admit(b)
	if err := s.migrateAdmissionHistory(ctx); err != nil {
		t.Fatal(err)
	}
	full, events := report()
	if full.Admitted != before.Admitted+2 || len(events) != 2 {
		t.Fatalf("full %+v %+v", full, events)
	}
	id := events[0].ID
	if err := s.correctAdmission(ctx, id, 2, " "); err == nil {
		t.Fatal("empty reason")
	}
	if err := s.correctAdmission(ctx, id, 2, "誤操作"); err != nil {
		t.Fatal(err)
	}
	corrected, events := report()
	if corrected != partial || events[0].CorrectedAt == "" || events[0].CorrectedBy == "" || events[0].Reason != "誤操作" {
		t.Fatal("audit")
	}
	if result, err := s.VerifyTicket(ctx, a); err != nil || result.Valid {
		t.Fatal("unrelated seat unlocked")
	}
	admit(b)
	if err := s.correctAdmission(ctx, id, 2, "再送"); !errors.Is(err, errAdmissionChanged) {
		t.Fatal("stale correction", err)
	}
	final, events := report()
	if final != full || len(events) != 3 || events[0].ID == id {
		t.Fatal("reentry")
	}
}

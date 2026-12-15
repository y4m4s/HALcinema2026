package main

import (
	"context"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"net/http/httptest"
	"testing"
)

func TestCatalogPublicationAndResize(t *testing.T) {
	ctx := context.Background()
	movies := openTestMovieStore(t)
	reservations, err := newReservationStore(movies.db)
	if err != nil {
		t.Fatal(err)
	}
	schedules := &scheduleStore{db: movies.db}
	input := validMovieInput()
	input.Status = "now"
	input.DurationMin = 90
	film, err := movies.Create(ctx, input, "")
	if err != nil || film.Publication != "draft" {
		t.Fatal(film, err)
	}
	in := scheduleTestInput()
	in.MovieID = film.ID
	in.Status = "published"
	first := mustSchedule(t, schedules, in)
	in.StartTime = "15:00"
	in.Status = "draft"
	mustSchedule(t, schedules, in)
	router := gin.New()
	router.GET("/api/catalog", catalogHandler(movies, reservations))
	check := func(visible bool, end string) {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", "/api/catalog", nil))
		var body struct {
			Movies []adminMovie
			Slots  []scheduleAvailabilityItem
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		found := false
		for _, m := range body.Movies {
			if m.ID == film.ID {
				found = true
			}
		}
		if found != visible {
			t.Fatal("unexpected listing", found)
		}
		actual := ""
		for _, s := range body.Slots {
			if s.MovieID == trailingInt(film.ID) {
				actual += s.End
			}
		}
		if actual != end {
			t.Fatalf("got %q want %q", actual, end)
		}
	}
	check(false, "")
	input.Publication = "published"
	input.DurationMin = 105
	if _, _, err = movies.Update(ctx, film.ID, input, ""); err != nil {
		t.Fatal(err)
	}
	check(true, "14:45")
	input.DurationMin = 106
	input.Publication = "hidden"
	if _, _, err = movies.Update(ctx, film.ID, input, ""); err == nil {
		t.Fatal("overlap accepted")
	}
	check(true, "14:45")
	if _, err = movies.db.Exec(`INSERT INTO reservations (schedule_id,customer_name,customer_email,customer_tel,status) VALUES (?,'テスト','test@example.com','09012345678','confirmed')`, first.ID); err != nil {
		t.Fatal(err)
	}
	input.Publication = "published"
	input.DurationMin = 90
	if _, _, err = movies.Update(ctx, film.ID, input, ""); err == nil {
		t.Fatal("reserved showtime resized")
	}
	check(true, "14:45")
	input.DurationMin = 105
	input.Publication = "hidden"
	if _, _, err = movies.Update(ctx, film.ID, input, ""); err == nil {
		t.Fatal("reserved showtime hidden")
	}
	check(true, "14:45")
	if _, err = movies.db.Exec(`UPDATE reservations SET status='cancelled' WHERE schedule_id=?`, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, err = movies.Update(ctx, film.ID, input, ""); err != nil {
		t.Fatal(err)
	}
	check(false, "")
	if _, err = reservations.Availability(ctx, reservationCreateRequest{MovieID: film.ID, Screen: "1", Date: in.Date, Start: "13:00"}); err == nil {
		t.Fatal("hidden showtime available", first.ID)
	}
}

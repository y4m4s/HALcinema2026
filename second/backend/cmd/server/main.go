package main

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type healthResponse struct {
	Service string `json:"service"`
	Status  string `json:"status"`
	Version string `json:"version"`
	Time    string `json:"time"`
}

func main() {
	initAdmin := flag.Bool("init-admin", false, "create an admin using ADMIN_ID and ADMIN_PASSWORD")
	resetAdmin := flag.Bool("reset-admin-password", false, "reset an existing admin password and revoke sessions")
	flag.Parse()
	frontendDist := getEnv("FRONTEND_DIST", filepath.Join("..", "frontend", "dist"))
	memberDBPath := getEnv("MEMBER_DB_PATH", defaultMemberDBPath())
	memberStore, err := openMemberStore(memberDBPath)
	if err != nil {
		panic(err)
	}
	defer memberStore.Close()
	auth, err := newAdminAuth(memberStore.db)
	if err != nil {
		panic(err)
	}
	if *initAdmin || *resetAdmin {
		if *initAdmin && *resetAdmin {
			panic("choose one admin provisioning option")
		}
		if err := auth.provision(context.Background(), os.Getenv("ADMIN_ID"), os.Getenv("ADMIN_PASSWORD"), *resetAdmin); err != nil {
			panic(err)
		}
		fmt.Println("Admin account updated.")
		return
	}
	router := gin.Default()
	if err := configureAdminProxies(router); err != nil {
		panic(err)
	}
	reservationStore, err := newReservationStore(memberStore.db)
	if err != nil {
		panic(err)
	}
	movieStore, err := newMovieStore(memberStore.db)
	if err != nil {
		panic(err)
	}
	salesStore, err := newSalesStore(memberStore.db)
	if err != nil {
		panic(err)
	}
	posters := posterStorage{dir: getEnv("POSTER_UPLOAD_DIR", filepath.Join(filepath.Dir(memberDBPath), "uploads", "posters"))}
	schedules := &scheduleStore{db: memberStore.db} // migrated by newReservationStore

	router.GET("/", func(c *gin.Context) {
		serveFrontend(c, frontendDist)
	})

	api := router.Group("/api")
	{
		api.GET("/health", func(c *gin.Context) {
			c.JSON(http.StatusOK, healthResponse{
				Service: "Gin API",
				Status:  "ok",
				Version: "v0.1.0",
				Time:    time.Now().Format(time.RFC3339),
			})
		})

		api.GET("/catalog", catalogHandler(movieStore, reservationStore))
		registerMemberRoutes(api, memberStore)
		registerReservationRoutes(api, reservationStore, memberStore)
		registerTicketRoutes(api, reservationStore, memberStore)
		registerAdminRoutes(api, auth, reservationStore, movieStore, posters, salesStore, schedules)
	}

	router.Static(strings.TrimSuffix(posterPublicPathPrefix, "/"), posters.dir)

	router.Static("/assets", filepath.Join(frontendDist, "assets"))
	router.Static("/css", filepath.Join(frontendDist, "css"))

	router.NoRoute(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "api route not found"})
			return
		}
		serveFrontend(c, frontendDist)
	})

	if err := router.Run(":" + getEnv("PORT", "8080")); err != nil {
		panic(err)
	}
}

func registerAdminRoutes(api *gin.RouterGroup, auth *adminAuth, reservations *reservationStore, movies *movieStore, posters posterStorage, sales *salesStore, schedules *scheduleStore) {
	auth.register(api)
	admin := api.Group("/admin", auth.require)
	auth.registerProtected(admin)
	registerReservationAdminRoutes(admin, reservations)
	registerMovieAdminRoutes(admin, movies, posters)
	registerSalesAdminRoutes(admin, sales)
	registerScheduleAdminRoutes(admin, schedules)
	registerTicketAdminRoutes(admin, reservations)
	registerAdmissionRoutes(admin, reservations)
}

func serveFrontend(c *gin.Context, frontendDist string) {
	indexPath := filepath.Join(frontendDist, "index.html")
	if _, err := os.Stat(indexPath); err != nil {
		c.JSON(http.StatusOK, gin.H{
			"service": "halcinema-second-api",
			"message": "Gin backend is running. Build frontend to serve React from this process.",
		})
		return
	}

	c.File(indexPath)
}

func getEnv(key string, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func defaultMemberDBPath() string {
	cwd, err := os.Getwd()
	if err != nil {
		return filepath.Join("..", "halcinema_members.sqlite3")
	}

	if filepath.Base(cwd) == "backend" && filepath.Base(filepath.Dir(cwd)) == "second" {
		return filepath.Join(filepath.Dir(cwd), "halcinema_members.sqlite3")
	}

	if filepath.Base(cwd) == "second" {
		return filepath.Join(cwd, "halcinema_members.sqlite3")
	}

	secondDir := filepath.Join(cwd, "second")
	if stat, err := os.Stat(secondDir); err == nil && stat.IsDir() {
		return filepath.Join(secondDir, "halcinema_members.sqlite3")
	}

	return filepath.Join("..", "halcinema_members.sqlite3")
}

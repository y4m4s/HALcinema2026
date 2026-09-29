package main

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

const (
	maxPosterBytes         = 5 * 1024 * 1024
	maxMovieFormBodyBytes  = maxPosterBytes + 512*1024
	posterPublicPathPrefix = "/api/uploads/posters/"
)

// 管理画面からアップロードされたポスター画像の保存先。
type posterStorage struct {
	dir string
}

func (p posterStorage) save(movieHint string, data []byte, ext string) (string, error) {
	if err := os.MkdirAll(p.dir, 0755); err != nil {
		return "", err
	}
	token, err := randomToken(12)
	if err != nil {
		return "", err
	}
	name := movieHint + "-" + token + ext
	if err := os.WriteFile(filepath.Join(p.dir, name), data, 0644); err != nil {
		return "", err
	}
	return posterPublicPathPrefix + name, nil
}

// remove はこのサーバーが保存した画像だけを消す（外部URLやパスの指定は無視する）。
func (p posterStorage) remove(url string) {
	name, ok := strings.CutPrefix(url, posterPublicPathPrefix)
	if !ok || name == "" || strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
		return
	}
	if err := os.Remove(filepath.Join(p.dir, name)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("poster remove failed: %v", err)
	}
}

func registerMovieAdminRoutes(api *gin.RouterGroup, movies *movieStore, posters posterStorage) {
	group := api.Group("/admin/movies")

	group.GET("", func(c *gin.Context) {
		list, err := movies.List(c.Request.Context())
		if err != nil {
			writeMovieStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, list)
	})

	group.GET("/:id", func(c *gin.Context) {
		movie, err := movies.Get(c.Request.Context(), c.Param("id"))
		if err != nil {
			writeMovieStoreError(c, err)
			return
		}
		c.JSON(http.StatusOK, movie)
	})

	group.POST("", func(c *gin.Context) {
		input, poster, ok := readMovieForm(c)
		if !ok {
			return
		}
		posterURL, ok := savePoster(c, posters, "new", input, poster)
		if !ok {
			return
		}
		movie, err := movies.Create(c.Request.Context(), input, posterURL)
		if err != nil {
			posters.remove(posterURL)
			writeMovieStoreError(c, err)
			return
		}
		c.JSON(http.StatusCreated, movie)
	})

	group.PUT("/:id", func(c *gin.Context) {
		id := c.Param("id")
		input, poster, ok := readMovieForm(c)
		if !ok {
			return
		}
		posterURL, ok := savePoster(c, posters, id, input, poster)
		if !ok {
			return
		}
		movie, replaced, err := movies.Update(c.Request.Context(), id, input, posterURL)
		if err != nil {
			posters.remove(posterURL)
			writeMovieStoreError(c, err)
			return
		}
		posters.remove(replaced)
		c.JSON(http.StatusOK, movie)
	})

	group.DELETE("/:id", func(c *gin.Context) {
		poster, err := movies.Delete(c.Request.Context(), c.Param("id"))
		if err != nil {
			writeMovieStoreError(c, err)
			return
		}
		posters.remove(poster)
		c.Status(http.StatusNoContent)
	})
}

type posterUpload struct {
	data []byte
	ext  string
}

// readMovieForm は multipart の "data"（JSON）と "poster"（画像・任意）を読む。
func readMovieForm(c *gin.Context) (adminMovieInput, *posterUpload, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxMovieFormBodyBytes)
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeMovieFieldErrors(c, map[string]string{"poster": "画像は5MB以下にしてください"})
			return adminMovieInput{}, nil, false
		}
		writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
		return adminMovieInput{}, nil, false
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}

	var input adminMovieInput
	if err := json.Unmarshal([]byte(c.Request.FormValue("data")), &input); err != nil {
		writeAPIError(c, http.StatusBadRequest, "入力内容を確認してください。")
		return adminMovieInput{}, nil, false
	}

	file, _, err := c.Request.FormFile("poster")
	if errors.Is(err, http.ErrMissingFile) {
		return input, nil, true
	}
	if err != nil {
		writeAPIError(c, http.StatusBadRequest, "画像を読み込めませんでした。")
		return adminMovieInput{}, nil, false
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxPosterBytes+1))
	if err != nil {
		writeAPIError(c, http.StatusBadRequest, "画像を読み込めませんでした。")
		return adminMovieInput{}, nil, false
	}
	if len(data) > maxPosterBytes {
		writeMovieFieldErrors(c, map[string]string{"poster": "画像は5MB以下にしてください"})
		return adminMovieInput{}, nil, false
	}

	// ファイル名や申告された種類は信用せず、中身で判定する。
	var ext string
	switch http.DetectContentType(data) {
	case "image/jpeg":
		ext = ".jpg"
	case "image/png":
		ext = ".png"
	default:
		writeMovieFieldErrors(c, map[string]string{"poster": "JPGまたはPNGの画像を選択してください"})
		return adminMovieInput{}, nil, false
	}
	return input, &posterUpload{data: data, ext: ext}, true
}

// savePoster は入力を検証してから画像を保存する（入力エラーで画像だけ残らないようにする）。
func savePoster(c *gin.Context, posters posterStorage, movieHint string, input adminMovieInput, poster *posterUpload) (string, bool) {
	if _, err := normalizeMovieInput(input); err != nil {
		writeMovieStoreError(c, err)
		return "", false
	}
	if poster == nil {
		return "", true
	}
	url, err := posters.save(sanitizeFileHint(movieHint), poster.data, poster.ext)
	if err != nil {
		log.Printf("poster save failed: %v", err)
		writeAPIError(c, http.StatusInternalServerError, "画像の保存に失敗しました。")
		return "", false
	}
	return url, true
}

func sanitizeFileHint(value string) string {
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "movie"
	}
	return b.String()
}

func writeMovieFieldErrors(c *gin.Context, fields map[string]string) {
	c.JSON(http.StatusBadRequest, gin.H{"error": "入力内容を確認してください。", "fields": fields})
}

func writeMovieStoreError(c *gin.Context, err error) {
	var validation movieValidationError
	switch {
	case errors.As(err, &validation):
		writeMovieFieldErrors(c, validation.Fields)
	case errors.Is(err, errMovieNotFound):
		writeAPIError(c, http.StatusNotFound, "映画が見つかりません。")
	case errors.Is(err, errMovieHasSchedules):
		writeAPIError(c, http.StatusConflict, "上映スケジュールが登録されているため削除できません。")
	default:
		log.Printf("movie admin error: %v", err)
		writeAPIError(c, http.StatusInternalServerError, "映画情報の処理に失敗しました。")
	}
}

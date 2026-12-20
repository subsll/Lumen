package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestVisibleText(t *testing.T) {
	got := visibleText([]byte(`<html><head><title>T</title><style>p{}</style></head><body>
		<h1>Hello   world</h1><script>alert(1)</script><p>First <b>para</b></p><img alt="logo"><div>Second</div></body></html>`))
	want := "Hello world\nFirst para\n[image: logo] Second"
	if got != want {
		t.Fatalf("visibleText:\n got %q\nwant %q", got, want)
	}
	if strings.Contains(got, "alert") {
		t.Fatal("script content leaked into text")
	}
}

func TestTruncate(t *testing.T) {
	if truncate("héllo", 10) != "héllo" {
		t.Fatal("short string changed")
	}
	if got := truncate("héllo wörld", 5); !strings.HasPrefix(got, "héllo\n") || !strings.Contains(got, "truncated") {
		t.Fatalf("truncate: %q", got)
	}
}

func TestMeliousModels(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sk-mel-good" {
			w.WriteHeader(401)
			w.Write([]byte(`{"error":{"message":"Invalid API key","code":"invalid_api_key"}}`))
			return
		}
		w.Write([]byte(`{"object":"list","data":[
			{"id":"zeta-chat","owned_by":"Z","_meta":{"type":"chat","capabilities":["vision","streaming"],"context_length":128000,
			 "pricing":{"input_cost_per_million_eur":"0.40","output_cost_per_million_eur":1.2}}},
			{"id":"embed-1","owned_by":"E","_meta":{"type":"embeddings"}},
			{"id":"alpha","owned_by":"A"},
			{"id":"obj-caps","owned_by":"O","_meta":{"type":"chat","capabilities":{"vision":false,"reasoning":true,"streaming":true},
			 "context_length":"32768","input_modalities":{"text":true},"pricing":null}}]}`))
	}))
	defer srv.Close()
	t.Setenv("MELIOUS_BASE_URL", srv.URL)

	models, err := meliousModels(context.Background(), "sk-mel-good")
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 3 || models[0].ID != "alpha" || models[1].ID != "obj-caps" || models[2].ID != "zeta-chat" {
		t.Fatalf("expected chat models sorted, got %+v", models)
	}
	if z := models[2]; !z.Vision || z.ContextLength != 128000 || z.InputEUR != 0.4 || z.OutputEUR != 1.2 {
		t.Fatalf("metadata not parsed: %+v", z)
	}
	if o := models[1]; o.Vision || !o.Reasoning || o.ContextLength != 32768 {
		t.Fatalf("object-form capabilities not parsed: %+v", o)
	}

	_, err = meliousModels(context.Background(), "sk-mel-bad")
	ae, ok := err.(*apiError)
	if !ok || ae.Status != http.StatusBadRequest || !strings.Contains(ae.Message, "Invalid API key") {
		t.Fatalf("bad key error: %#v", err)
	}
}

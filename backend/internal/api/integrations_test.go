package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestParseSelector(t *testing.T) {
	for in, want := range map[string]Selector{
		" John.Doe+x@Example.com ":     {"email", "john.doe+x@example.com"},
		"Example.CO.UK.":               {"domain", "example.co.uk"},
		"https://www.example.com/a?b=": {"domain", "www.example.com"},
	} {
		if got, err := parseSelector(in); err != nil || got != want {
			t.Errorf("%q: got %v, %v", in, got, err)
		}
	}
	for _, in := range []string{"", "john", "report.pdf", "com", "co.uk", "a@b", `a"@example.com`, `example.com" OR email:"x`, "a@b@example.com", "10.0.0.1"} {
		if got, err := parseSelector(in); err == nil {
			t.Errorf("%q: accepted as %v", in, got)
		}
	}
}

func TestFindSelectors(t *testing.T) {
	got := findSelectors("Mail from Jane.Roe@corp.example.org, see report.pdf", "https://www.example.com/x and someone@gmail.com; jane.roe@corp.example.org")
	want := []Selector{{"email", "jane.roe@corp.example.org"}, {"domain", "example.org"}, {"email", "someone@gmail.com"}, {"domain", "example.com"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %v\nwant %v", got, want)
	}
	if n := len(findSelectors(strings.Repeat("a", 10))); n != 0 {
		t.Fatalf("found %d in plain text", n)
	}
}

func TestDehashedSearch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Dehashed-Api-Key") != "good" {
			w.WriteHeader(401)
			w.Write([]byte(`{"error":"bad key"}`))
			return
		}
		var q struct {
			Query string `json:"query"`
			Size  int    `json:"size"`
		}
		json.NewDecoder(r.Body).Decode(&q)
		if r.Method != "POST" || r.URL.Path != "/search" || q.Query != "domain:example.com" || q.Size != 10000 {
			t.Errorf("unexpected request %s %s %+v", r.Method, r.URL.Path, q)
		}
		w.Write([]byte(`{"balance":41,"total":12000,"took":"1ms","entries":[
			{"id":"1","email":["A@example.com"],"password":["s3cret-value"],"username":[""],"social":{"x":"@a"},"database_name":"LeakOne"},
			{"id":"2","email":"a@example.com","hashed_password":["s3cret-hash"],"database_name":"LeakOne","raw_record":{"x":"s3cret-raw"}},
			{"id":"3","email":["b@other.com"],"phone":null,"database_name":""}]}`))
	}))
	defer srv.Close()
	t.Setenv("DEHASHED_BASE_URL", srv.URL)

	res, err := dehashedSearch(context.Background(), "good", Selector{"domain", "example.com"})
	if err != nil {
		t.Fatal(err)
	}
	want := breachResult{Total: 12000, Read: 3, Accounts: 1, Credits: 41, Sources: []BreachSource{
		{"LeakOne", 2, []string{"email", "hashed_password", "password", "social"}},
		{"Unnamed source", 1, []string{"email"}},
	}, Records: []BreachRecord{
		{"LeakOne", map[string][]string{"email": {"A@example.com"}, "social": {"x: @a"}}, []string{"password"}},
		{"LeakOne", map[string][]string{"email": {"a@example.com"}}, []string{"hashed_password"}},
		{"Unnamed source", map[string][]string{"email": {"b@other.com"}}, nil},
	}}
	if !reflect.DeepEqual(res, want) {
		t.Fatalf("got  %+v\nwant %+v", res, want)
	}
	if b, _ := json.Marshal(res); strings.Contains(string(b), "s3cret") {
		t.Fatal("a leaked password was kept")
	}

	// A 401 from DeHashed must not reach the browser as one: that means "vault locked".
	_, err = dehashedSearch(context.Background(), "bad", Selector{"domain", "example.com"})
	var ae *apiError
	if !errors.As(err, &ae) || ae.Status != http.StatusBadRequest {
		t.Fatalf("got %v", err)
	}
}

func TestDehashedQuery(t *testing.T) {
	if got := dehashedQuery(Selector{"email", "a@example.com"}); got != `email:"a@example.com"` {
		t.Error(got)
	}
	if got := dehashedQuery(Selector{"domain", "my-site.example.com"}); got != "domain:my-site.example.com" {
		t.Error(got)
	}
}

func TestDehashedDoesNotFollowRedirects(t *testing.T) {
	leaked := false
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { leaked = true }))
	defer other.Close()
	srv := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusFound))
	defer srv.Close()
	t.Setenv("DEHASHED_BASE_URL", srv.URL)
	if _, err := dehashedInfo(context.Background(), "key"); err == nil || leaked {
		t.Fatalf("redirect followed: err=%v leaked=%v", err, leaked)
	}
}

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

// DeHashed (https://dehashed.com) searches leaked databases. This is a client
// for the two calls of its v2 API that Lumen needs.

// dehashedPageSize is the most records one request can return. Every request
// costs a search credit, so Lumen reads a single, full page.
const dehashedPageSize = 10000

func dehashedBaseURL() string {
	if u := strings.TrimRight(os.Getenv("DEHASHED_BASE_URL"), "/"); u != "" {
		return u
	}
	return "https://api.dehashed.com/v2"
}

var dehashedHTTP = &http.Client{
	Timeout: 90 * time.Second,
	// Go forwards custom headers, so following a redirect could leak the key.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type dehashedAccount struct {
	SearchAccess  bool `json:"search_access"`
	SearchCredits int  `json:"search_credits"`
}

func dehashedCall(ctx context.Context, key, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, dehashedBaseURL()+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Dehashed-Api-Key", key)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := dehashedHTTP.Do(req)
	if err != nil {
		return &apiError{http.StatusBadGateway, "DeHashed is unreachable: " + err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return dehashedError(resp)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256<<20)).Decode(out); err != nil {
		return &apiError{http.StatusBadGateway, "unexpected reply from DeHashed: " + err.Error()}
	}
	return nil
}

func dehashedError(resp *http.Response) error {
	var body struct {
		Error   string `json:"error"`
		Message string `json:"message"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	json.Unmarshal(raw, &body)
	msg := body.Error
	if msg == "" {
		msg = body.Message
	}
	if msg == "" {
		msg = http.StatusText(resp.StatusCode)
	}
	// Never pass on a 401: to the web app that means "the vault is locked".
	status, prefix := http.StatusBadGateway, "DeHashed error"
	switch resp.StatusCode {
	case http.StatusBadRequest:
		status, prefix = http.StatusBadRequest, "DeHashed did not accept the search"
	case http.StatusUnauthorized, http.StatusForbidden:
		// DeHashed uses these for a wrong key, no search subscription and no credits alike.
		status, prefix = http.StatusBadRequest, "DeHashed refused the request; check the API key, search subscription and credits"
	case http.StatusTooManyRequests:
		status, prefix = http.StatusTooManyRequests, "DeHashed rate limit reached; try again shortly"
	}
	return &apiError{status, fmt.Sprintf("%s (%d: %s)", prefix, resp.StatusCode, msg)}
}

// dehashedInfo reads the account's credits. It is free.
func dehashedInfo(ctx context.Context, key string) (dehashedAccount, error) {
	var a dehashedAccount
	err := dehashedCall(ctx, key, http.MethodGet, "/info/user", nil, &a)
	return a, err
}

// BreachSource is one leaked database that matched.
type BreachSource struct {
	Name    string `json:"name"`
	Records int    `json:"records"`
	// Exposed lists the kinds of data the matching records hold, e.g. "password".
	Exposed []string `json:"exposed"`
}

// BreachRecord is one leaked record, without its secrets.
type BreachRecord struct {
	Source string              `json:"source"`
	Fields map[string][]string `json:"fields"`
	// Withheld names data the record holds that Lumen does not keep, e.g. "password".
	Withheld []string `json:"withheld,omitempty"`
}

// keptFields are the fields whose values Lumen keeps. Anything else, above all
// passwords and hashes, is only mentioned by name.
var keptFields = keySet(`email username name dob phone address company url social ip_address
	license_plate vin cryptocurrency_address`)

type breachResult struct {
	Total, Read, Accounts int
	Sources               []BreachSource
	Records               []BreachRecord
	Credits               int // left on the account
}

// dehashedQuery writes a selector in DeHashed's search syntax. Without quotes an
// email address is split into words, which returns records that have nothing to
// do with it; a domain with quotes is refused as a format error. Neither kind of
// Selector can hold a quote or a space.
func dehashedQuery(sel Selector) string {
	if sel.Type == "domain" {
		return "domain:" + sel.Value
	}
	return sel.Type + `:"` + sel.Value + `"`
}

// dehashedSearch looks a selector up. It costs one search credit.
func dehashedSearch(ctx context.Context, key string, sel Selector) (breachResult, error) {
	var out struct {
		Balance int              `json:"balance"`
		Total   int              `json:"total"`
		Entries []map[string]any `json:"entries"`
	}
	err := dehashedCall(ctx, key, http.MethodPost, "/search", map[string]any{
		"query": dehashedQuery(sel),
		"page":  1, "size": dehashedPageSize, "regex": false, "wildcard": false, "de_dupe": false,
	}, &out)
	if err != nil {
		return breachResult{}, err
	}
	res := summarizeBreaches(out.Entries, sel)
	res.Total, res.Credits = max(out.Total, res.Read), out.Balance
	return res, nil
}

// summarizeBreaches groups records by the source they came from and drops the
// passwords and hashes: they go no further than here.
func summarizeBreaches(entries []map[string]any, sel Selector) breachResult {
	type group struct {
		records int
		exposed map[string]bool
	}
	groups := map[string]*group{}
	accounts := map[string]bool{}
	records := make([]BreachRecord, 0, len(entries))
	for _, e := range entries {
		name := strings.Join(stringValues(e["database_name"]), ", ")
		if name == "" {
			name = "Unnamed source"
		}
		g := groups[name]
		if g == nil {
			g = &group{exposed: map[string]bool{}}
			groups[name] = g
		}
		g.records++
		rec := BreachRecord{Source: name, Fields: map[string][]string{}}
		for field, v := range e {
			values := stringValues(v)
			if field == "id" || field == "database_name" || field == "raw_record" || len(values) == 0 {
				continue
			}
			g.exposed[field] = true
			if keptFields[field] {
				rec.Fields[field] = values
			} else {
				rec.Withheld = append(rec.Withheld, field)
			}
		}
		sort.Strings(rec.Withheld)
		records = append(records, rec)
		if sel.Type == "domain" {
			for _, m := range stringValues(e["email"]) {
				if m = strings.ToLower(m); strings.HasSuffix(m, "@"+sel.Value) {
					accounts[m] = true
				}
			}
		}
	}
	res := breachResult{Read: len(entries), Accounts: len(accounts), Sources: []BreachSource{}, Records: records}
	for name, g := range groups {
		src := BreachSource{Name: name, Records: g.records, Exposed: []string{}}
		for f := range g.exposed {
			src.Exposed = append(src.Exposed, f)
		}
		sort.Strings(src.Exposed)
		res.Sources = append(res.Sources, src)
	}
	sort.Slice(res.Sources, func(i, j int) bool {
		a, b := res.Sources[i], res.Sources[j]
		if a.Records != b.Records {
			return a.Records > b.Records
		}
		return a.Name < b.Name
	})
	return res
}

// stringValues reads a field that may be a list, a single value or missing, and
// drops empty values.
func stringValues(v any) []string {
	switch x := v.(type) {
	case nil:
		return nil
	case []any:
		var out []string
		for _, e := range x {
			out = append(out, stringValues(e)...)
		}
		return out
	case map[string]any:
		var out []string
		for k, e := range x {
			for _, s := range stringValues(e) {
				out = append(out, k+": "+s)
			}
		}
		sort.Strings(out)
		return out
	default:
		if s := strings.TrimSpace(fmt.Sprint(x)); s != "" {
			return []string{s}
		}
		return nil
	}
}

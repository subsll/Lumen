package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lumenforensics/lumen/internal/collector"
	"github.com/lumenforensics/lumen/internal/pagetext"
)

// wake nudges the scheduler when a check is requested now.
var wake = make(chan struct{}, 1)

var allowPrivate = os.Getenv("COLLECTOR_ALLOW_PRIVATE") == "true"

const userAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

func validateSpec(s *collector.MonitorSpec) error {
	if s.Kind != collector.KindWeb && s.Kind != collector.KindFile {
		return errors.New("kind must be web or file")
	}
	u, err := url.Parse(strings.TrimSpace(s.URL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return errors.New("URL must be an absolute http(s) URL")
	}
	s.URL = u.String()
	if s.IntervalSeconds < 300 {
		return errors.New("the shortest interval is 5 minutes")
	}
	if s.Selector != "" {
		if _, err := pagetext.ParseSelector(s.Selector); err != nil {
			return err
		}
	}
	if _, err := pagetext.CompileIgnore(s.IgnorePatterns); err != nil {
		return err
	}
	if s.IgnorePatterns == nil {
		s.IgnorePatterns = []string{}
	}
	return nil
}

// ---- scheduler ----

type monitorRow struct {
	ID, Kind, URL, Selector string
	Interval                int
	Ignore                  []string
	LastOutcome, LastSHA    *string
	LastText                *string
	Validators              map[string]string
	Failures                int
}

// runScheduler starts due checks. At most two run at once (the capture service
// runs two browsers), and never two against the same host.
func (a *app) runScheduler(ctx context.Context) {
	sem := make(chan struct{}, 2)
	var mu sync.Mutex
	busyHost := map[string]bool{}
	busyMon := map[string]bool{}
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		id, err := a.loadIdentity(ctx)
		if err == nil && id.paired() {
			rows, err := a.db.Query(ctx, `SELECT id, kind, url, selector, interval_seconds, ignore_patterns, last_outcome, last_sha256, last_text,
				COALESCE(last_validators, '{}'::jsonb), failures FROM monitors WHERE NOT paused AND next_check_at <= now() ORDER BY next_check_at LIMIT 20`)
			if err == nil {
				var due []monitorRow
				for rows.Next() {
					var m monitorRow
					var vals []byte
					if rows.Scan(&m.ID, &m.Kind, &m.URL, &m.Selector, &m.Interval, &m.Ignore, &m.LastOutcome, &m.LastSHA, &m.LastText, &vals, &m.Failures) == nil {
						json.Unmarshal(vals, &m.Validators)
						due = append(due, m)
					}
				}
				rows.Close()
				for _, m := range due {
					host := hostOf(m.URL)
					mu.Lock()
					skip := busyHost[host] || busyMon[m.ID]
					if !skip {
						busyHost[host], busyMon[m.ID] = true, true
					}
					mu.Unlock()
					if skip {
						continue
					}
					sem <- struct{}{}
					go func(m monitorRow) {
						defer func() {
							<-sem
							mu.Lock()
							delete(busyHost, host)
							delete(busyMon, m.ID)
							mu.Unlock()
						}()
						a.runCheck(ctx, id, m)
					}(m)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-wake:
		}
	}
}

func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	return strings.ToLower(u.Hostname())
}

// observation is what a check found, before it is signed.
type observation struct {
	check      collector.Check
	text       string // normalised text for the next comparison (web)
	validators map[string]string
	bundle     *collector.Bundle
	backoff    bool
}

func (a *app) runCheck(ctx context.Context, id *identity, m monitorRow) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Minute)
	defer cancel()
	var obs observation
	switch m.Kind {
	case collector.KindFile:
		obs = a.checkFile(ctx, m)
	default:
		obs = a.checkWeb(ctx, m)
	}
	c := &obs.check
	c.V = collector.ProtocolVersion
	c.ID = uuid.NewString()
	c.MonitorID = m.ID
	c.CollectorID = id.CollectorID
	c.Kind = m.Kind
	c.URL = m.URL
	c.Method = "public"
	c.CollectorAgent = "Lumen Collector " + version
	if m.LastSHA != nil {
		c.PrevSHA256 = *m.LastSHA
	}

	// Stage a capture whenever the state changes: first check, a change, removal or return.
	var stagedID *string
	var sealed []byte
	if obs.bundle != nil {
		payloadNoCapture, _ := json.Marshal(c)
		obs.bundle.Check = payloadNoCapture
		plain, err := json.Marshal(obs.bundle)
		if err == nil {
			sealed, err = collector.Seal(id.LumenPub, plain)
		}
		if err != nil {
			slog.Error("seal capture", "monitor", m.ID, "err", err)
		} else {
			sum := sha256.Sum256(plain)
			sid := uuid.NewString()
			stagedID = &sid
			c.Capture = &collector.CaptureRef{ID: sid, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(plain))}
		}
	}
	payload, _ := json.Marshal(c)
	sig := collector.Sign(id.Priv, payload)

	interval := time.Duration(m.Interval) * time.Second
	failures := 0
	if c.Outcome == collector.OutcomeError || obs.backoff {
		failures = m.Failures + 1
		interval = min(interval*time.Duration(1<<min(failures, 5)), 24*time.Hour)
	}
	jitter := time.Duration((rand.Float64()*0.4 - 0.2) * float64(interval))
	next := time.Now().Add(interval + jitter)

	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if stagedID != nil {
			if _, err := tx.Exec(ctx, `INSERT INTO staged (id, sealed, sha256, size) VALUES ($1,$2,$3,$4)`,
				*stagedID, sealed, c.Capture.SHA256, c.Capture.Size); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO checks (id, monitor_id, payload, signature, staged_id) VALUES ($1,$2,$3,$4,$5)`,
			c.ID, m.ID, payload, sig, stagedID); err != nil {
			return err
		}
		vals, _ := json.Marshal(obs.validators)
		determinate := c.Outcome != collector.OutcomeError && c.Outcome != collector.OutcomeInconclusive
		_, err := tx.Exec(ctx, `UPDATE monitors SET last_check_at=$2, next_check_at=$3, failures=$4, last_outcome=$5,
			last_sha256 = CASE WHEN $6 AND $7 <> '' THEN $7 ELSE last_sha256 END,
			last_text = CASE WHEN $6 AND $7 <> '' THEN $8 ELSE last_text END,
			last_validators = CASE WHEN $6 THEN $9::jsonb ELSE last_validators END
			WHERE id=$1`, m.ID, c.CheckedAt, next, failures, c.Outcome, determinate, c.ContentSHA256, obs.text, string(vals))
		return err
	})
	if err != nil {
		slog.Error("store check", "monitor", m.ID, "err", err)
		return
	}
	slog.Info("checked", "monitor", m.ID, "outcome", c.Outcome, "status", c.HTTPStatus, "staged", stagedID != nil, "reason", c.Reason)
}

// ---- web pages ----

type captureDoc struct {
	FinalURL string `json:"final_url"`
	Title    string `json:"title"`
	HTTP     *struct {
		Status int `json:"status"`
	} `json:"http"`
	HTML []byte `json:"html"`
}

func (a *app) capture(ctx context.Context, target string) ([]byte, *captureDoc, error) {
	body, _ := json.Marshal(map[string]string{"url": target})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, a.captureURL+"/v1/capture", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 4 * time.Minute}).Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("capture service unreachable: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, nil, errors.New(strings.TrimSpace(string(raw)))
	}
	var doc captureDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, nil, err
	}
	return raw, &doc, nil
}

var loginPaths = []string{"/login", "/signin", "/sign-in", "/authwall", "/accounts/login", "/i/flow/login", "/checkpoint", "/challenge", "/captcha"}
var blockTitles = []string{"just a moment", "attention required", "access denied", "are you a robot", "security check", "verify you are human"}

// wall reports a reason when the page is a login wall, bot check or block page.
func wall(requested string, doc *captureDoc) string {
	status := 0
	if doc.HTTP != nil {
		status = doc.HTTP.Status
	}
	switch {
	case status == 401 || status == 403:
		return fmt.Sprintf("access refused (HTTP %d)", status)
	case status == 429:
		return "rate limited (HTTP 429)"
	case status >= 500:
		return fmt.Sprintf("server error (HTTP %d)", status)
	}
	title := strings.ToLower(doc.Title)
	for _, t := range blockTitles {
		if strings.Contains(title, t) {
			return "bot check: " + doc.Title
		}
	}
	if fu, err := url.Parse(doc.FinalURL); err == nil && doc.FinalURL != requested {
		p := strings.ToLower(fu.Path)
		for _, lp := range loginPaths {
			if strings.HasPrefix(p, lp) || strings.Contains(p, lp+"/") {
				return "redirected to a login page: " + doc.FinalURL
			}
		}
	}
	return ""
}

func (a *app) checkWeb(ctx context.Context, m monitorRow) observation {
	obs := observation{check: collector.Check{CheckedAt: time.Now().UTC(), Extractor: pagetext.Extractor}}
	c := &obs.check
	prevRemoved := m.LastOutcome != nil && *m.LastOutcome == collector.OutcomeRemoved

	raw, doc, err := a.capture(ctx, m.URL)
	if err != nil && strings.Contains(err.Error(), "cannot resolve") {
		// Confirm before calling a domain gone.
		time.Sleep(30 * time.Second)
		raw, doc, err = a.capture(ctx, m.URL)
		if err != nil && strings.Contains(err.Error(), "cannot resolve") {
			c.Outcome, c.Reason = collector.OutcomeRemoved, "the domain no longer resolves"
			return obs
		}
	}
	if err != nil {
		c.Outcome, c.Reason = collector.OutcomeError, truncate(err.Error(), 300)
		return obs
	}
	if doc.HTTP != nil {
		c.HTTPStatus = doc.HTTP.Status
	}
	c.FinalURL, c.Title = doc.FinalURL, truncate(doc.Title, 300)

	if c.HTTPStatus == 404 || c.HTTPStatus == 410 {
		if !prevRemoved {
			time.Sleep(20 * time.Second)
			raw2, doc2, err := a.capture(ctx, m.URL)
			if err != nil || doc2.HTTP == nil || (doc2.HTTP.Status != 404 && doc2.HTTP.Status != 410) {
				c.Outcome, c.Reason = collector.OutcomeInconclusive, "returned 404 once, then not; will check again"
				return obs
			}
			raw, doc = raw2, doc2
			obs.bundle = webBundle(raw, doc)
		}
		c.Outcome, c.Reason = collector.OutcomeRemoved, fmt.Sprintf("HTTP %d", c.HTTPStatus)
		return obs
	}
	if reason := wall(m.URL, doc); reason != "" {
		c.Outcome, c.Reason = collector.OutcomeInconclusive, reason
		obs.backoff = c.HTTPStatus == 429 || c.HTTPStatus >= 500
		return obs
	}

	text := pagetext.VisibleText(doc.HTML)
	if m.Selector != "" {
		sel, err := pagetext.SelectedText(doc.HTML, m.Selector)
		if err != nil || sel == "" {
			c.Outcome, c.Reason = collector.OutcomeInconclusive, "the selector "+m.Selector+" matched nothing on the page"
			return obs
		}
		text = sel
	}
	ignore, _ := pagetext.CompileIgnore(m.Ignore)
	norm := pagetext.Normalize(text, ignore)
	obs.text = norm
	c.ContentSHA256 = pagetext.SHA256(norm)
	c.ContentChars = len([]rune(norm))

	switch {
	case m.LastSHA == nil:
		c.Outcome = collector.OutcomeBaseline
	case prevRemoved:
		c.Outcome = collector.OutcomeRestored
	case *m.LastSHA != c.ContentSHA256:
		c.Outcome = collector.OutcomeChanged
		prev := ""
		if m.LastText != nil {
			prev = *m.LastText
		}
		c.LinesAdded, c.LinesRemoved = pagetext.LineDiff(prev, norm)
	default:
		c.Outcome = collector.OutcomeUnchanged
	}
	if c.Outcome != collector.OutcomeUnchanged {
		obs.bundle = webBundle(raw, doc)
	}
	return obs
}

func webBundle(raw []byte, doc *captureDoc) *collector.Bundle {
	ex, emb := pagetext.Extract(doc.HTML, "page.html")
	exJSON, _ := json.MarshalIndent(ex, "", "  ")
	embJSON, _ := json.MarshalIndent(emb, "", "  ")
	return &collector.Bundle{Capture: raw, Extracted: exJSON, Embedded: embJSON}
}

func truncate(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}

// ---- files ----

func (a *app) newFetchClient() *http.Client {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if a.proxy != "" {
		if pu, err := url.Parse(a.proxy); err == nil {
			tr.Proxy = http.ProxyURL(pu)
		}
	} else {
		tr.Proxy = nil
	}
	return &http.Client{
		Transport: tr,
		Timeout:   5 * time.Minute,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("too many redirects")
			}
			return checkPublic(req.Context(), req.URL)
		},
	}
}

// checkPublic refuses targets on private networks, unless allowed.
func checkPublic(ctx context.Context, u *url.URL) error {
	if allowPrivate {
		return nil
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, u.Hostname())
	if err != nil {
		return fmt.Errorf("cannot resolve %s: %w", u.Hostname(), err)
	}
	for _, ip := range ips {
		if ip.IP.IsPrivate() || ip.IP.IsLoopback() || ip.IP.IsLinkLocalUnicast() || ip.IP.IsUnspecified() {
			return fmt.Errorf("%s resolves to a private address", u.Hostname())
		}
	}
	return nil
}

func (a *app) fetch(ctx context.Context, method, target string) (*http.Response, error) {
	u, err := url.Parse(target)
	if err != nil {
		return nil, err
	}
	if a.proxy == "" {
		if err := checkPublic(ctx, u); err != nil {
			return nil, err
		}
	}
	req, _ := http.NewRequestWithContext(ctx, method, target, nil)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "*/*")
	return a.http.Do(req)
}

func validatorsOf(resp *http.Response) map[string]string {
	v := map[string]string{}
	for _, h := range []string{"ETag", "Last-Modified", "Content-Length"} {
		if s := resp.Header.Get(h); s != "" {
			v[h] = s
		}
	}
	return v
}

func (a *app) checkFile(ctx context.Context, m monitorRow) observation {
	obs := observation{check: collector.Check{CheckedAt: time.Now().UTC()}}
	c := &obs.check
	prevRemoved := m.LastOutcome != nil && *m.LastOutcome == collector.OutcomeRemoved

	status := func(code int) string {
		switch {
		case code == 404 || code == 410:
			return collector.OutcomeRemoved
		case code == 401 || code == 403 || code == 429 || code >= 500:
			return collector.OutcomeInconclusive
		}
		return ""
	}

	// A HEAD request first: if the validators are unchanged, nothing is downloaded.
	if head, err := a.fetch(ctx, http.MethodHead, m.URL); err == nil {
		head.Body.Close()
		c.HTTPStatus, c.FinalURL = head.StatusCode, head.Request.URL.String()
		v := validatorsOf(head)
		if head.StatusCode == 200 && m.LastSHA != nil && !prevRemoved && len(v) > 0 && len(m.Validators) > 0 && sameValidators(v, m.Validators) {
			c.Outcome, c.ContentSHA256 = collector.OutcomeUnchanged, *m.LastSHA
			obs.validators = v
			return obs
		}
	}

	resp, err := a.fetch(ctx, http.MethodGet, m.URL)
	if err != nil {
		if strings.Contains(err.Error(), "cannot resolve") {
			c.Outcome, c.Reason = collector.OutcomeRemoved, "the domain no longer resolves"
		} else {
			c.Outcome, c.Reason = collector.OutcomeError, truncate(err.Error(), 300)
		}
		return obs
	}
	defer resp.Body.Close()
	c.HTTPStatus, c.FinalURL = resp.StatusCode, resp.Request.URL.String()
	if o := status(resp.StatusCode); o != "" {
		c.Outcome, c.Reason = o, fmt.Sprintf("HTTP %d", resp.StatusCode)
		obs.backoff = resp.StatusCode == 429 || resp.StatusCode >= 500
		return obs
	}
	if resp.StatusCode != 200 {
		c.Outcome, c.Reason = collector.OutcomeInconclusive, fmt.Sprintf("unexpected HTTP %d", resp.StatusCode)
		return obs
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, a.fileMax+1))
	if err != nil {
		c.Outcome, c.Reason = collector.OutcomeError, "download failed: "+truncate(err.Error(), 200)
		return obs
	}
	if int64(len(data)) > a.fileMax {
		c.Outcome, c.Reason = collector.OutcomeError, fmt.Sprintf("file is larger than the %d MB limit", a.fileMax>>20)
		return obs
	}
	sum := sha256.Sum256(data)
	c.ContentSHA256 = hex.EncodeToString(sum[:])
	c.ContentChars = len(data)
	obs.validators = validatorsOf(resp)

	switch {
	case m.LastSHA == nil:
		c.Outcome = collector.OutcomeBaseline
	case prevRemoved:
		c.Outcome = collector.OutcomeRestored
	case *m.LastSHA != c.ContentSHA256:
		c.Outcome = collector.OutcomeChanged
	default:
		c.Outcome = collector.OutcomeUnchanged
	}
	if c.Outcome != collector.OutcomeUnchanged {
		headers := map[string]string{}
		for k := range resp.Header {
			headers[k] = resp.Header.Get(k)
		}
		mt, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		obs.bundle = &collector.Bundle{File: &collector.FileCapture{
			RequestedURL: m.URL, FinalURL: c.FinalURL, Status: resp.StatusCode, Headers: headers,
			MimeType: mt, Filename: fileName(resp), FetchedAt: c.CheckedAt, Data: data,
		}}
	}
	return obs
}

func sameValidators(a, b map[string]string) bool {
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return len(a) == len(b)
}

func fileName(resp *http.Response) string {
	if _, params, err := mime.ParseMediaType(resp.Header.Get("Content-Disposition")); err == nil && params["filename"] != "" {
		return path.Base(params["filename"])
	}
	if b := path.Base(resp.Request.URL.Path); b != "" && b != "/" && b != "." {
		return b
	}
	return "download"
}

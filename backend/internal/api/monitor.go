package api

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lumenforensics/lumen/internal/collector"
	"github.com/lumenforensics/lumen/internal/pagetext"
)

// ---- the paired collector ----

type collectorLink struct {
	Name, Endpoint, CollectorID, CollectorName string
	Ed25519Pub                                 ed25519.PublicKey
	ServerCertSHA, ClientCertSHA, SecretSHA    string
	X25519Pub                                  []byte
	PairedAt                                   time.Time
	LastSyncAt                                 *time.Time
	LastSyncError                              string
	LastSeq                                    int64
}

type collectorSecret struct {
	CertPEM    string `json:"cert_pem"`
	KeyPEM     string `json:"key_pem"`
	X25519Priv []byte `json:"x25519_priv"`
}

var errNotPaired = badRequest("no collector is paired; pair one in Settings → Collector")

func (s *Server) loadCollectorLink(ctx context.Context) (*collectorLink, error) {
	var l collectorLink
	var pub []byte
	err := s.DB.QueryRow(ctx, `SELECT name, endpoint, collector_id, collector_name, ed25519_pub, server_cert_sha256, client_cert_sha256,
		secret_sha256, x25519_pub, paired_at, last_sync_at, last_sync_error, last_seq FROM collector_link WHERE id=1`).
		Scan(&l.Name, &l.Endpoint, &l.CollectorID, &l.CollectorName, &pub, &l.ServerCertSHA, &l.ClientCertSHA, &l.SecretSHA,
			&l.X25519Pub, &l.PairedAt, &l.LastSyncAt, &l.LastSyncError, &l.LastSeq)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNotPaired
	}
	if err != nil {
		return nil, err
	}
	l.Ed25519Pub = ed25519.PublicKey(pub)
	return &l, nil
}

// collectorConn is an authenticated connection to the paired collector.
type collectorConn struct {
	link   *collectorLink
	secret collectorSecret
	client *http.Client
}

func (s *Server) collectorConn(ctx context.Context) (*collectorConn, error) {
	link, err := s.loadCollectorLink(ctx)
	if err != nil {
		return nil, err
	}
	rc, err := s.Vault.Get(ctx, link.SecretSHA)
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	var sec collectorSecret
	if err := json.NewDecoder(rc).Decode(&sec); err != nil {
		return nil, err
	}
	cert, err := tls.X509KeyPair([]byte(sec.CertPEM), []byte(sec.KeyPEM))
	if err != nil {
		return nil, err
	}
	tr := &http.Transport{TLSClientConfig: collector.PinnedClientTLS(cert, link.ServerCertSHA, nil), ForceAttemptHTTP2: true}
	return &collectorConn{link: link, secret: sec, client: &http.Client{Transport: tr, Timeout: 2 * time.Minute}}, nil
}

func (c *collectorConn) do(ctx context.Context, method, path string, body any, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.link.Endpoint, "/")+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.client.Do(req)
	if err != nil {
		return &apiError{http.StatusBadGateway, "collector unreachable: " + err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		json.Unmarshal(raw, &e)
		if e.Error == "" {
			e.Error = strings.TrimSpace(string(raw))
		}
		return &apiError{http.StatusBadGateway, fmt.Sprintf("collector (%d): %s", resp.StatusCode, e.Error)}
	}
	if out == nil {
		return nil
	}
	if b, ok := out.(*[]byte); ok {
		*b, err = io.ReadAll(io.LimitReader(resp.Body, 2<<30))
		return err
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func normalizeEndpoint(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", badRequest("the collector address must look like https://host:9443")
	}
	if u.Port() == "" {
		u.Host += ":9443"
	}
	return u.Scheme + "://" + u.Host, nil
}

// pairCollector performs the pairing handshake and stores the keys in the vault.
func (s *Server) pairCollector(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Endpoint string `json:"endpoint"`
		Code     string `json:"code"`
		Name     string `json:"name"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	if _, err := s.loadCollectorLink(ctx); err == nil {
		writeErr(w, badRequest("a collector is already paired; unpair it first"))
		return
	}
	endpoint, err := normalizeEndpoint(in.Endpoint)
	if err != nil {
		writeErr(w, err)
		return
	}
	if len(collector.NormalizeCode(in.Code)) != 16 {
		writeErr(w, badRequest("the pairing code has 16 letters and digits, like K7QD-2MXA-P9TR-WC4E"))
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "Lumen"
	}

	certPEM, keyPEM, err := collector.NewSelfSignedCert("lumen-" + uuid.NewString()[:8])
	if err != nil {
		writeErr(w, err)
		return
	}
	cert, _ := tls.X509KeyPair(certPEM, keyPEM)
	xPriv, xPub, err := collector.NewX25519()
	if err != nil {
		writeErr(w, err)
		return
	}
	var seen string
	client := &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{TLSClientConfig: collector.PinnedClientTLS(cert, "", &seen)}}
	if resp, err := client.Get(endpoint + "/healthz"); err != nil {
		writeErr(w, &apiError{http.StatusBadGateway, "cannot reach the collector at " + endpoint + ": " + err.Error()})
		return
	} else {
		resp.Body.Close()
	}
	// From here on, only the certificate seen above is accepted.
	client = &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{TLSClientConfig: collector.PinnedClientTLS(cert, seen, nil)}}
	nonce := make([]byte, 16)
	rand.Read(nonce)
	req := collector.PairRequest{
		LumenName: name, X25519Pub: xPub, ClientCertSHA: collector.CertSHA256(cert.Certificate[0]),
		ServerCertSHA: seen, Nonce: hex.EncodeToString(nonce),
	}
	req.MAC = collector.PairMAC(in.Code, req.MACFields()...)
	body, _ := json.Marshal(req)
	resp, err := client.Post(endpoint+"/v1/pair", "application/json", bytes.NewReader(body))
	if err != nil {
		writeErr(w, &apiError{http.StatusBadGateway, "pairing failed: " + err.Error()})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		var e struct {
			Error string `json:"error"`
		}
		json.NewDecoder(resp.Body).Decode(&e)
		writeErr(w, badRequest("the collector refused pairing: %s", e.Error))
		return
	}
	var pr collector.PairResponse
	if err := json.NewDecoder(resp.Body).Decode(&pr); err != nil {
		writeErr(w, err)
		return
	}
	if pr.ServerCertSHA != seen || len(pr.Ed25519Pub) != ed25519.PublicKeySize ||
		!collector.EqualMAC(pr.MAC, collector.PairMAC(in.Code, pr.MACFields(req.Nonce)...)) {
		writeErr(w, &apiError{http.StatusBadGateway, "the collector's answer could not be verified; someone may be intercepting the connection. Nothing was saved."})
		return
	}

	secret, _ := json.Marshal(collectorSecret{CertPEM: string(certPEM), KeyPEM: string(keyPEM), X25519Priv: xPriv})
	put, err := s.Vault.Put(ctx, bytes.NewReader(secret))
	if err != nil {
		writeErr(w, err)
		return
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO collector_link (id, name, endpoint, collector_id, collector_name, ed25519_pub,
			server_cert_sha256, client_cert_sha256, secret_sha256, x25519_pub) VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			name, endpoint, pr.CollectorID, pr.Name, pr.Ed25519Pub, seen, req.ClientCertSHA, put.SHA256, xPub); err != nil {
			return err
		}
		// Monitors defined earlier are sent to the new collector.
		if _, err := tx.Exec(ctx, `UPDATE monitors SET pending_push = true WHERE status <> 'stopped'`); err != nil {
			return err
		}
		_, err := s.record(ctx, tx, eventInput{Action: "collector.paired", Details: map[string]any{
			"collector_id": pr.CollectorID, "collector_name": pr.Name, "endpoint": endpoint,
			"collector_ed25519_pub": hex.EncodeToString(pr.Ed25519Pub), "collector_cert_sha256": seen,
			"lumen_cert_sha256": req.ClientCertSHA,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	go s.SyncCollector(context.WithoutCancel(ctx))
	s.collectorStatus(w, r)
}

func (s *Server) unpairCollector(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	link, err := s.loadCollectorLink(ctx)
	if err != nil {
		writeErr(w, err)
		return
	}
	remote := "collector confirmed"
	if c, err := s.collectorConn(ctx); err == nil {
		if err := c.do(ctx, http.MethodPost, "/v1/unpair", nil, nil); err != nil {
			remote = "collector unreachable: " + err.Error()
		}
	} else {
		remote = err.Error()
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM collector_link WHERE id=1`); err != nil {
			return err
		}
		_, err := s.record(ctx, tx, eventInput{Action: "collector.unpaired", Details: map[string]any{
			"collector_id": link.CollectorID, "endpoint": link.Endpoint, "remote": remote}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) collectorStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	link, err := s.loadCollectorLink(ctx)
	if err != nil {
		writeJSON(w, 200, map[string]any{"paired": false})
		return
	}
	out := map[string]any{
		"paired": true, "name": link.Name, "endpoint": link.Endpoint, "collector_id": link.CollectorID,
		"collector_name": link.CollectorName, "paired_at": link.PairedAt, "last_sync_at": link.LastSyncAt,
		"last_sync_error": link.LastSyncError, "certificate_sha256": link.ServerCertSHA,
		"ed25519_pub": hex.EncodeToString(link.Ed25519Pub),
	}
	if r.URL.Query().Get("remote") == "0" {
		writeJSON(w, 200, out)
		return
	}
	c, err := s.collectorConn(ctx)
	if err == nil {
		sctx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		var info collector.CollectorInfo
		if err = c.do(sctx, http.MethodGet, "/v1/status", nil, &info); err == nil {
			out["remote"] = info
		}
	}
	if err != nil {
		out["remote_error"] = err.Error()
	}
	writeJSON(w, 200, out)
}

func (s *Server) syncCollectorNow(w http.ResponseWriter, r *http.Request) {
	n, err := s.SyncCollector(r.Context())
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]int{"received": n})
}

// ---- monitors ----

type Monitor struct {
	ID             string     `json:"id"`
	CaseID         string     `json:"case_id"`
	CaseReference  string     `json:"case_reference"`
	CaseTitle      string     `json:"case_title"`
	EvidenceRoot   *string    `json:"evidence_root"`
	RootExhibit    *string    `json:"root_exhibit"`
	Kind           string     `json:"kind"`
	URL            string     `json:"url"`
	Title          string     `json:"title"`
	Interval       int        `json:"interval_seconds"`
	Selector       string     `json:"selector"`
	IgnorePatterns []string   `json:"ignore_patterns"`
	Status         string     `json:"status"`
	PendingPush    bool       `json:"pending_push"`
	State          string     `json:"state"`
	LastOutcome    *string    `json:"last_outcome"`
	LastReason     string     `json:"last_reason"`
	CheckCount     int        `json:"check_count"`
	CaptureCount   int        `json:"capture_count"`
	UnreadAlerts   int        `json:"unread_alerts"`
	LastCheckAt    *time.Time `json:"last_check_at"`
	LastChangeAt   *time.Time `json:"last_change_at"`
	CreatedAt      time.Time  `json:"created_at"`
	Recent         []string   `json:"recent"` // outcomes of the last 30 checks, oldest first
}

const monitorSelect = `SELECT m.id, m.case_id, c.reference, c.title, m.evidence_root,
	CASE WHEN r.id IS NULL THEN NULL ELSE c.reference || '-E' || lpad(r.number::text, 3, '0') END,
	m.kind, m.url, m.title, m.interval_seconds, m.selector, m.ignore_patterns, m.status, m.pending_push, m.state,
	m.last_outcome, m.last_reason, m.check_count,
	(SELECT count(*) FROM monitor_checks k WHERE k.monitor_id = m.id AND k.evidence_id IS NOT NULL),
	(SELECT count(*) FROM monitor_alerts a WHERE a.monitor_id = m.id AND a.read_at IS NULL),
	m.last_check_at, m.last_change_at, m.created_at,
	COALESCE((SELECT array_agg(outcome ORDER BY checked_at) FROM (SELECT outcome, checked_at FROM monitor_checks k
		WHERE k.monitor_id = m.id ORDER BY checked_at DESC LIMIT 30) t), '{}')
	FROM monitors m JOIN cases c ON c.id = m.case_id LEFT JOIN evidence r ON r.id = m.evidence_root `

func (s *Server) queryMonitors(ctx context.Context, where string, args ...any) ([]Monitor, error) {
	rows, err := s.DB.Query(ctx, monitorSelect+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Monitor{}
	for rows.Next() {
		var m Monitor
		if err := rows.Scan(&m.ID, &m.CaseID, &m.CaseReference, &m.CaseTitle, &m.EvidenceRoot, &m.RootExhibit, &m.Kind, &m.URL,
			&m.Title, &m.Interval, &m.Selector, &m.IgnorePatterns, &m.Status, &m.PendingPush, &m.State, &m.LastOutcome,
			&m.LastReason, &m.CheckCount, &m.CaptureCount, &m.UnreadAlerts, &m.LastCheckAt, &m.LastChangeAt, &m.CreatedAt, &m.Recent); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Server) listMonitors(w http.ResponseWriter, r *http.Request) {
	where, args := "WHERE m.status <> 'stopped' ", []any{}
	if r.URL.Query().Get("all") == "1" {
		where = "WHERE true "
	}
	if c := r.URL.Query().Get("case_id"); c != "" {
		if _, err := uuid.Parse(c); err == nil {
			args = append(args, c)
			where += "AND m.case_id = $1 "
		}
	}
	list, err := s.queryMonitors(r.Context(), where+"ORDER BY m.created_at DESC", args...)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"items": list})
}

type MonitorCheck struct {
	ID            string    `json:"id"`
	CheckedAt     time.Time `json:"checked_at"`
	Outcome       string    `json:"outcome"`
	HTTPStatus    int       `json:"http_status"`
	FinalURL      string    `json:"final_url"`
	Title         string    `json:"title"`
	ContentSHA256 string    `json:"content_sha256"`
	LinesAdded    int       `json:"lines_added"`
	LinesRemoved  int       `json:"lines_removed"`
	Reason        string    `json:"reason"`
	EvidenceID    *string   `json:"evidence_id"`
	Exhibit       *string   `json:"exhibit"`
	ReceivedAt    time.Time `json:"received_at"`
}

func (s *Server) getMonitor(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	list, err := s.queryMonitors(ctx, "WHERE m.id = $1", id)
	if err != nil {
		writeErr(w, err)
		return
	}
	if len(list) == 0 {
		writeErr(w, errNotFound)
		return
	}
	rows, err := s.DB.Query(ctx, `SELECT k.id, k.checked_at, k.outcome, k.http_status, k.final_url, k.title, k.content_sha256,
		k.lines_added, k.lines_removed, k.reason, k.evidence_id,
		CASE WHEN e.id IS NULL THEN NULL ELSE c.reference || '-E' || lpad(e.number::text, 3, '0') END, k.received_at
		FROM monitor_checks k LEFT JOIN evidence e ON e.id = k.evidence_id LEFT JOIN cases c ON c.id = e.case_id
		WHERE k.monitor_id = $1 ORDER BY k.checked_at DESC LIMIT 200`, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	checks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[MonitorCheck])
	if err != nil {
		writeErr(w, err)
		return
	}
	alerts, err := s.queryAlerts(ctx, "WHERE a.monitor_id = $1 ORDER BY a.created_at DESC LIMIT 50", id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"monitor": list[0], "checks": checks, "alerts": alerts})
}

func cleanPatterns(in []string) []string {
	out := []string{}
	for _, p := range in {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func validateMonitorInput(kind, rawURL string, interval int, selector string, ignore []string) (string, error) {
	if kind != "web" && kind != "file" {
		return "", badRequest("kind must be web or file")
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return "", badRequest("enter a full http(s) URL")
	}
	if interval < 300 || interval > 7*24*3600 {
		return "", badRequest("the interval must be between 5 minutes and 7 days")
	}
	if selector != "" {
		if _, err := pagetext.ParseSelector(selector); err != nil {
			return "", badRequest("%v", err)
		}
	}
	if _, err := pagetext.CompileIgnore(ignore); err != nil {
		return "", badRequest("%v", err)
	}
	return u.String(), nil
}

func (s *Server) createMonitor(w http.ResponseWriter, r *http.Request) {
	var in struct {
		CaseID         string   `json:"case_id"`
		EvidenceID     string   `json:"evidence_id"`
		Kind           string   `json:"kind"`
		URL            string   `json:"url"`
		Title          string   `json:"title"`
		Interval       int      `json:"interval_seconds"`
		Selector       string   `json:"selector"`
		IgnorePatterns []string `json:"ignore_patterns"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	if _, err := s.loadCollectorLink(ctx); err != nil {
		writeErr(w, err)
		return
	}
	var root *string
	if in.EvidenceID != "" {
		// "Monitor this": follow the exhibit's series and watch the same URL.
		if _, err := uuid.Parse(in.EvidenceID); err != nil {
			writeErr(w, errNotFound)
			return
		}
		rid, err := s.snapshotRoot(ctx, in.EvidenceID)
		if err != nil {
			writeErr(w, err)
			return
		}
		var kind, address, requested, title string
		if err := s.DB.QueryRow(ctx, `SELECT case_id, kind, url, COALESCE(capture->>'requested_url',''), title FROM evidence WHERE id=$1`, rid).
			Scan(&in.CaseID, &kind, &address, &requested, &title); err != nil {
			writeErr(w, err)
			return
		}
		root = &rid
		if in.URL == "" {
			in.URL = requested
			if in.URL == "" {
				in.URL = address
			}
		}
		if in.Kind == "" {
			in.Kind = map[string]string{"web_capture": "web", "file": "file"}[kind]
		}
		if in.Title == "" {
			in.Title = title
		}
	}
	if in.Interval == 0 {
		in.Interval = 6 * 3600
	}
	in.IgnorePatterns = cleanPatterns(in.IgnorePatterns)
	in.Selector = strings.TrimSpace(in.Selector)
	target, err := validateMonitorInput(in.Kind, in.URL, in.Interval, in.Selector, in.IgnorePatterns)
	if err != nil {
		writeErr(w, err)
		return
	}
	if _, err := uuid.Parse(in.CaseID); err != nil {
		writeErr(w, badRequest("choose a case"))
		return
	}
	id := uuid.NewString()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		var caseRef, status string
		if err := tx.QueryRow(ctx, `SELECT reference, status FROM cases WHERE id=$1`, in.CaseID).Scan(&caseRef, &status); err != nil {
			return badRequest("case not found")
		}
		if status == "closed" || status == "archived" {
			return badRequest("case is %s; reopen it to monitor for it", status)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO monitors (id, case_id, evidence_root, kind, url, title, interval_seconds, selector, ignore_patterns)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, id, in.CaseID, root, in.Kind, target, strings.TrimSpace(in.Title), in.Interval, in.Selector, in.IgnorePatterns); err != nil {
			return err
		}
		_, err := s.record(ctx, tx, eventInput{CaseID: in.CaseID, EvidenceID: deref(root), Action: "monitor.created", Details: map[string]any{
			"monitor_id": id, "kind": in.Kind, "url": target, "interval_seconds": in.Interval,
			"selector": in.Selector, "ignore_patterns": in.IgnorePatterns,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	s.pushMonitors(ctx)
	list, err := s.queryMonitors(ctx, "WHERE m.id = $1", id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, list[0])
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (s *Server) updateMonitor(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Status         *string   `json:"status"`
		Title          *string   `json:"title"`
		Interval       *int      `json:"interval_seconds"`
		Selector       *string   `json:"selector"`
		IgnorePatterns *[]string `json:"ignore_patterns"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	list, err := s.queryMonitors(ctx, "WHERE m.id = $1", id)
	if err != nil || len(list) == 0 {
		writeErr(w, errNotFound)
		return
	}
	m := list[0]
	if m.Status == "stopped" {
		writeErr(w, badRequest("this monitor was stopped; create a new one to watch again"))
		return
	}
	changes := map[string]any{}
	if in.Status != nil && *in.Status != m.Status {
		if *in.Status != "active" && *in.Status != "paused" && *in.Status != "stopped" {
			writeErr(w, badRequest("status must be active, paused or stopped"))
			return
		}
		changes["status"] = map[string]string{"from": m.Status, "to": *in.Status}
		m.Status = *in.Status
	}
	if in.Title != nil && strings.TrimSpace(*in.Title) != m.Title {
		changes["title"] = map[string]string{"from": m.Title, "to": strings.TrimSpace(*in.Title)}
		m.Title = strings.TrimSpace(*in.Title)
	}
	if in.Interval != nil && *in.Interval != m.Interval {
		changes["interval_seconds"] = map[string]int{"from": m.Interval, "to": *in.Interval}
		m.Interval = *in.Interval
	}
	if in.Selector != nil && strings.TrimSpace(*in.Selector) != m.Selector {
		changes["selector"] = map[string]string{"from": m.Selector, "to": strings.TrimSpace(*in.Selector)}
		m.Selector = strings.TrimSpace(*in.Selector)
	}
	if in.IgnorePatterns != nil {
		p := cleanPatterns(*in.IgnorePatterns)
		if strings.Join(p, "\n") != strings.Join(m.IgnorePatterns, "\n") {
			changes["ignore_patterns"] = map[string]any{"from": m.IgnorePatterns, "to": p}
			m.IgnorePatterns = p
		}
	}
	if len(changes) == 0 {
		writeJSON(w, 200, m)
		return
	}
	if _, err := validateMonitorInput(m.Kind, m.URL, m.Interval, m.Selector, m.IgnorePatterns); err != nil {
		writeErr(w, err)
		return
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE monitors SET status=$2, title=$3, interval_seconds=$4, selector=$5, ignore_patterns=$6,
			pending_push=true, updated_at=now() WHERE id=$1`, id, m.Status, m.Title, m.Interval, m.Selector, m.IgnorePatterns); err != nil {
			return err
		}
		changes["monitor_id"] = id
		_, err := s.record(ctx, tx, eventInput{CaseID: m.CaseID, EvidenceID: deref(m.EvidenceRoot), Action: "monitor.updated", Details: changes})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	s.pushMonitors(ctx)
	list, _ = s.queryMonitors(ctx, "WHERE m.id = $1", id)
	writeJSON(w, 200, list[0])
}

func (s *Server) checkMonitorNow(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	s.pushMonitors(ctx)
	c, err := s.collectorConn(ctx)
	if err != nil {
		writeErr(w, err)
		return
	}
	if err := c.do(ctx, http.MethodPost, "/v1/monitors/"+id+"/check", nil, nil); err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

// pushMonitors sends changed monitor definitions to the collector.
func (s *Server) pushMonitors(ctx context.Context) error {
	c, err := s.collectorConn(ctx)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT id, kind, url, interval_seconds, selector, ignore_patterns, status FROM monitors WHERE pending_push`)
	if err != nil {
		return err
	}
	type row struct {
		spec   collector.MonitorSpec
		status string
	}
	var pending []row
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.spec.ID, &x.spec.Kind, &x.spec.URL, &x.spec.IntervalSeconds, &x.spec.Selector, &x.spec.IgnorePatterns, &x.status); err != nil {
			rows.Close()
			return err
		}
		pending = append(pending, x)
	}
	rows.Close()
	for _, x := range pending {
		if x.status == "stopped" {
			err = c.do(ctx, http.MethodDelete, "/v1/monitors/"+x.spec.ID, nil, nil)
		} else {
			x.spec.Paused = x.status == "paused"
			err = c.do(ctx, http.MethodPut, "/v1/monitors/"+x.spec.ID, x.spec, nil)
		}
		if err != nil {
			return err
		}
		s.DB.Exec(ctx, `UPDATE monitors SET pending_push=false WHERE id=$1`, x.spec.ID)
	}
	return nil
}

// ---- alerts ----

type MonitorAlert struct {
	ID            string     `json:"id"`
	MonitorID     string     `json:"monitor_id"`
	MonitorTitle  string     `json:"monitor_title"`
	MonitorURL    string     `json:"monitor_url"`
	CaseReference string     `json:"case_reference"`
	CheckID       *string    `json:"check_id"`
	Kind          string     `json:"kind"`
	Summary       string     `json:"summary"`
	EvidenceID    *string    `json:"evidence_id"`
	Exhibit       *string    `json:"exhibit"`
	CreatedAt     time.Time  `json:"created_at"`
	ReadAt        *time.Time `json:"read_at"`
}

func (s *Server) queryAlerts(ctx context.Context, where string, args ...any) ([]MonitorAlert, error) {
	rows, err := s.DB.Query(ctx, `SELECT a.id, a.monitor_id, m.title, m.url, c.reference, a.check_id, a.kind, a.summary, a.evidence_id,
		CASE WHEN e.id IS NULL THEN NULL ELSE c.reference || '-E' || lpad(e.number::text, 3, '0') END, a.created_at, a.read_at
		FROM monitor_alerts a JOIN monitors m ON m.id = a.monitor_id JOIN cases c ON c.id = m.case_id
		LEFT JOIN evidence e ON e.id = a.evidence_id `+where, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[MonitorAlert])
}

func (s *Server) listAlerts(w http.ResponseWriter, r *http.Request) {
	where := "WHERE true "
	if r.URL.Query().Get("unread") == "1" {
		where = "WHERE a.read_at IS NULL "
	}
	list, err := s.queryAlerts(r.Context(), where+"ORDER BY a.created_at DESC LIMIT 100")
	if err != nil {
		writeErr(w, err)
		return
	}
	var unread int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM monitor_alerts WHERE read_at IS NULL`).Scan(&unread)
	writeJSON(w, 200, map[string]any{"items": list, "unread": unread})
}

func (s *Server) markAlertsRead(w http.ResponseWriter, r *http.Request) {
	var in struct {
		IDs       []string `json:"ids"`
		MonitorID string   `json:"monitor_id"`
		All       bool     `json:"all"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	var err error
	switch {
	case in.All:
		_, err = s.DB.Exec(ctx, `UPDATE monitor_alerts SET read_at=now() WHERE read_at IS NULL`)
	case in.MonitorID != "":
		_, err = s.DB.Exec(ctx, `UPDATE monitor_alerts SET read_at=now() WHERE read_at IS NULL AND monitor_id::text=$1`, in.MonitorID)
	default:
		_, err = s.DB.Exec(ctx, `UPDATE monitor_alerts SET read_at=now() WHERE read_at IS NULL AND id::text = ANY($1)`, in.IDs)
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// monitorBadge feeds the sidebar.
func (s *Server) monitorBadge(w http.ResponseWriter, r *http.Request) {
	var unread, active int
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM monitor_alerts WHERE read_at IS NULL`).Scan(&unread)
	s.DB.QueryRow(r.Context(), `SELECT count(*) FROM monitors WHERE status='active'`).Scan(&active)
	writeJSON(w, 200, map[string]int{"unread": unread, "active": active})
}

// ---- sync ----

var syncMu sync.Mutex

// RunCollectorSync pulls checks and captures from the paired collector every minute.
func (s *Server) RunCollectorSync(ctx context.Context) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		if n, err := s.SyncCollector(ctx); err != nil && !errors.Is(err, errNotPaired) && ctx.Err() == nil {
			slog.Warn("collector sync", "err", err)
		} else if n > 0 {
			slog.Info("collector sync", "checks", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// SyncCollector pushes pending monitor changes, then receives every new check,
// verifies its signature, ingests its capture as evidence, and acknowledges.
func (s *Server) SyncCollector(ctx context.Context) (int, error) {
	syncMu.Lock()
	defer syncMu.Unlock()
	if _, err := s.loadCollectorLink(ctx); err != nil {
		return 0, err
	}
	n, err := s.syncOnce(ctx)
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	s.DB.Exec(context.WithoutCancel(ctx), `UPDATE collector_link SET last_sync_at=now(), last_sync_error=$1 WHERE id=1`, msg)
	return n, err
}

func (s *Server) syncOnce(ctx context.Context) (int, error) {
	if err := s.pushMonitors(ctx); err != nil {
		return 0, err
	}
	c, err := s.collectorConn(ctx)
	if err != nil {
		return 0, err
	}
	total := 0
	for {
		var batch collector.SyncBatch
		if err := c.do(ctx, http.MethodGet, fmt.Sprintf("/v1/sync?after=%d", c.link.LastSeq), nil, &batch); err != nil {
			return total, err
		}
		if len(batch.Checks) == 0 {
			return total, nil
		}
		var upTo int64
		for _, sc := range batch.Checks {
			if err := s.ingestCheck(ctx, c, sc); err != nil {
				// Acknowledge what was stored so far; this check is retried next time.
				if upTo > 0 {
					c.do(ctx, http.MethodPost, "/v1/sync/ack", map[string]int64{"up_to": upTo}, nil)
				}
				return total, fmt.Errorf("check %d: %w", sc.Seq, err)
			}
			upTo = sc.Seq
			total++
		}
		if err := c.do(ctx, http.MethodPost, "/v1/sync/ack", map[string]int64{"up_to": upTo}, nil); err != nil {
			return total, err
		}
		s.DB.Exec(ctx, `UPDATE collector_link SET last_seq=$1 WHERE id=1`, upTo)
		c.link.LastSeq = upTo
		if !batch.More {
			return total, nil
		}
	}
}

type monitorState struct {
	CaseID, Kind, URL, Title, State string
	Root                            *string
	LastOutcome                     *string
	Streak                          int
}

func (s *Server) ingestCheck(ctx context.Context, conn *collectorConn, sc collector.SignedCheck) error {
	if !collector.Verify(conn.link.Ed25519Pub, sc.Payload, sc.Signature) {
		return errors.New("signature does not verify against the paired collector's key; nothing from it was stored")
	}
	var chk collector.Check
	if err := json.Unmarshal(sc.Payload, &chk); err != nil {
		return err
	}
	if chk.CollectorID != conn.link.CollectorID {
		return fmt.Errorf("check claims collector %s, but %s is paired", chk.CollectorID, conn.link.CollectorID)
	}
	var exists bool
	s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM monitor_checks WHERE id=$1)`, chk.ID).Scan(&exists)
	if exists {
		return nil
	}
	var m monitorState
	err := s.DB.QueryRow(ctx, `SELECT case_id, kind, url, title, state, evidence_root, last_outcome, problem_streak FROM monitors WHERE id=$1`, chk.MonitorID).
		Scan(&m.CaseID, &m.Kind, &m.URL, &m.Title, &m.State, &m.Root, &m.LastOutcome, &m.Streak)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil // monitor no longer exists here
	}
	if err != nil {
		return err
	}

	// Fetch, open and verify the sealed capture, then store it as evidence.
	var evidenceID, exhibit string
	if chk.Capture != nil {
		var sealed []byte
		if err := conn.do(ctx, http.MethodGet, "/v1/staged/"+chk.Capture.ID, nil, &sealed); err != nil {
			return err
		}
		plain, err := collector.Open(conn.secret.X25519Priv, sealed)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(plain)
		if hex.EncodeToString(sum[:]) != chk.Capture.SHA256 || int64(len(plain)) != chk.Capture.Size {
			return errors.New("capture does not match the hash in the signed check")
		}
		var b collector.Bundle
		if err := json.Unmarshal(plain, &b); err != nil {
			return err
		}
		var inner collector.Check
		if json.Unmarshal(b.Check, &inner) != nil || inner.ID != chk.ID {
			return errors.New("capture belongs to a different check")
		}
		ev, err := s.storeCollected(ctx, conn, m, chk, sc, b, hex.EncodeToString(sum[:]))
		if err != nil {
			return err
		}
		evidenceID, exhibit = ev.ID, ev.ExhibitRef
	}

	alertKind, summary := alertFor(m, chk)
	return s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO monitor_checks (id, monitor_id, seq, checked_at, outcome, http_status, final_url, title,
			content_sha256, lines_added, lines_removed, reason, payload, signature, evidence_id)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
			chk.ID, chk.MonitorID, sc.Seq, chk.CheckedAt, chk.Outcome, chk.HTTPStatus, chk.FinalURL, chk.Title, chk.ContentSHA256,
			chk.LinesAdded, chk.LinesRemoved, chk.Reason, sc.Payload, sc.Signature, nilIfEmpty(evidenceID)); err != nil {
			return err
		}
		state, streak := m.State, 0
		switch chk.Outcome {
		case collector.OutcomeBaseline, collector.OutcomeUnchanged, collector.OutcomeChanged, collector.OutcomeRestored:
			state = "online"
		case collector.OutcomeRemoved:
			state = "removed"
		case collector.OutcomeError, collector.OutcomeInconclusive:
			streak = m.Streak + 1
		}
		changed := chk.Outcome == collector.OutcomeChanged || chk.Outcome == collector.OutcomeRestored ||
			(chk.Outcome == collector.OutcomeRemoved && m.State != "removed")
		if _, err := tx.Exec(ctx, `UPDATE monitors SET state=$2, last_outcome=$3, last_reason=$4, problem_streak=$5,
			check_count=check_count+1, last_check_at=GREATEST(last_check_at, $6),
			last_change_at = CASE WHEN $7 THEN $6 ELSE last_change_at END,
			evidence_root = COALESCE(evidence_root, $8) WHERE id=$1`,
			chk.MonitorID, state, chk.Outcome, chk.Reason, streak, chk.CheckedAt, changed, nilIfEmpty(evidenceID)); err != nil {
			return err
		}
		if alertKind == "" {
			return nil
		}
		if exhibit != "" {
			summary += " Captured as " + exhibit + "."
		}
		if _, err := tx.Exec(ctx, `INSERT INTO monitor_alerts (id, monitor_id, check_id, kind, summary, evidence_id) VALUES ($1,$2,$3,$4,$5,$6)`,
			uuid.NewString(), chk.MonitorID, chk.ID, alertKind, summary, nilIfEmpty(evidenceID)); err != nil {
			return err
		}
		if evidenceID != "" {
			return nil // the capture already has its own custody record
		}
		_, err := s.record(ctx, tx, eventInput{CaseID: m.CaseID, EvidenceID: deref(m.Root), Action: "monitor.alert", Details: map[string]any{
			"monitor_id": chk.MonitorID, "check_id": chk.ID, "outcome": chk.Outcome, "kind": alertKind, "summary": summary,
			"checked_at": chk.CheckedAt, "collector_id": chk.CollectorID, "reason": chk.Reason,
			"check_sha256": sha256Hex(sc.Payload),
		}})
		return err
	})
}

func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func sha256Hex(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// alertFor decides whether a check deserves the investigator's attention.
func alertFor(m monitorState, c collector.Check) (kind, summary string) {
	when := c.CheckedAt.UTC().Format("2006-01-02 15:04 UTC")
	switch c.Outcome {
	case collector.OutcomeBaseline:
		return "baseline", "Monitoring started: first capture made at " + when + "."
	case collector.OutcomeChanged:
		if m.Kind == "file" {
			return "changed", "The file changed at " + when + "."
		}
		return "changed", fmt.Sprintf("The page changed at %s: %d lines added, %d removed.", when, c.LinesAdded, c.LinesRemoved)
	case collector.OutcomeRemoved:
		if m.State == "removed" {
			return "", ""
		}
		return "removed", fmt.Sprintf("The %s is gone since %s (%s).", map[string]string{"web": "page", "file": "file"}[m.Kind], when, c.Reason)
	case collector.OutcomeRestored:
		return "restored", "Back online at " + when + " after being removed."
	case collector.OutcomeError, collector.OutcomeInconclusive:
		if m.Streak+1 == 3 {
			if c.Outcome == collector.OutcomeError {
				return "unreachable", "Three checks in a row failed (" + c.Reason + ")."
			}
			return "blocked", "Three checks in a row were inconclusive (" + c.Reason + ")."
		}
	}
	return "", ""
}

// storeCollected registers a collector capture as evidence in the monitor's case,
// as the next capture in the monitor's series.
func (s *Server) storeCollected(ctx context.Context, conn *collectorConn, m monitorState, chk collector.Check, sc collector.SignedCheck, b collector.Bundle, bundleSHA string) (Evidence, error) {
	record, _ := json.MarshalIndent(map[string]any{
		"format":                "lumen-collection/1",
		"collector_id":          conn.link.CollectorID,
		"collector_name":        conn.link.CollectorName,
		"collector_ed25519_pub": base64.StdEncoding.EncodeToString(conn.link.Ed25519Pub),
		"check":                 json.RawMessage(sc.Payload),
		"check_payload_base64":  base64.StdEncoding.EncodeToString(sc.Payload),
		"signature_base64":      base64.StdEncoding.EncodeToString(sc.Signature),
		"signature_verified":    true,
		"bundle_sha256":         bundleSHA,
		"received_at":           time.Now().UTC(),
		"how_to_verify":         "Ed25519-verify signature_base64 over the bytes of check_payload_base64 with collector_ed25519_pub.",
	}, "", "  ")

	in := captureRequest{CaseID: m.CaseID, Title: m.Title, Tags: []string{"monitor"}}
	if m.Root != nil {
		in.SnapshotOf = *m.Root
		var caseRef string
		var number int
		if err := s.DB.QueryRow(ctx, `SELECT c.reference, e.number FROM evidence e JOIN cases c ON c.id=e.case_id WHERE e.id=$1`, *m.Root).Scan(&caseRef, &number); err == nil {
			in.SnapshotOfRef = exhibitRef(caseRef, number)
		}
		plan, err := s.seriesPlan(ctx, *m.Root)
		if err != nil {
			return Evidence{}, err
		}
		in.planFields = plan
	}
	reason := map[string]string{
		collector.OutcomeBaseline: "first check", collector.OutcomeChanged: "content changed",
		collector.OutcomeRemoved: "removed", collector.OutcomeRestored: "back online",
	}[chk.Outcome]
	in.Description = fmt.Sprintf("Captured automatically by monitor (%s) on collector %s.", reason, conn.link.CollectorName)
	details := map[string]any{
		"monitor_id": chk.MonitorID, "check_id": chk.ID, "outcome": chk.Outcome, "checked_at": chk.CheckedAt,
		"collector_id": chk.CollectorID, "signature_verified": true, "bundle_sha256": bundleSHA,
		"lines_added": chk.LinesAdded, "lines_removed": chk.LinesRemoved,
	}
	method := fmt.Sprintf("%s (%s, %s check)", chk.CollectorAgent, conn.link.CollectorName, chk.Method)
	location := "Lumen Vault (encrypted), collected remotely"

	if b.File != nil {
		return s.storeCollectedFile(ctx, in, chk, b.File, record, details, method, location)
	}
	var cap captureResponse
	if err := json.Unmarshal(b.Capture, &cap); err != nil {
		return Evidence{}, fmt.Errorf("capture: %w", err)
	}
	extra := []extraArtifact{{Role: "collection", Filename: ".collection.json", MimeType: "application/json", Data: record}}
	if len(b.Extracted) > 0 {
		extra = append(extra, extraArtifact{Role: "extracted", Filename: ".extracted.json", MimeType: "application/json", Data: b.Extracted})
	}
	if len(b.Embedded) > 0 {
		extra = append(extra, extraArtifact{Role: "embedded", Filename: ".embedded.json", MimeType: "application/json", Data: b.Embedded})
	}
	if in.Title == "" {
		in.Title = cap.Title
	}
	return s.storeCapture(ctx, in, cap, storeOptions{
		Action: "evidence.collected", AcquisitionMethod: method, Location: location, Extra: extra,
		Meta:    map[string]any{"collector": map[string]any{"collector_id": chk.CollectorID, "check_id": chk.ID, "monitor_id": chk.MonitorID, "outcome": chk.Outcome}},
		Details: details,
	})
}

func (s *Server) storeCollectedFile(ctx context.Context, in captureRequest, chk collector.Check, f *collector.FileCapture, record []byte, details map[string]any, method, location string) (Evidence, error) {
	put, err := s.Vault.Put(ctx, bytes.NewReader(f.Data))
	if err != nil {
		return Evidence{}, err
	}
	if put.SHA256 != chk.ContentSHA256 {
		return Evidence{}, errors.New("the vault's hash of the file differs from the collector's signed hash")
	}
	mt := f.MimeType
	if mt == "" {
		mt = "application/octet-stream"
	}
	arts := []newArtifact{{Role: "original", Filename: f.Filename, MimeType: mt, Put: put, ClientSHA256: chk.ContentSHA256}}
	httpRecord, _ := json.MarshalIndent(map[string]any{
		"requested_url": f.RequestedURL, "final_url": f.FinalURL, "status": f.Status, "headers": f.Headers, "fetched_at": f.FetchedAt,
	}, "", "  ")
	for _, x := range []extraArtifact{
		{Role: "collection", Filename: f.Filename + ".collection.json", MimeType: "application/json", Data: record},
		{Role: "http", Filename: f.Filename + ".http.json", MimeType: "application/json", Data: httpRecord},
	} {
		p, err := s.Vault.Put(ctx, bytes.NewReader(x.Data))
		if err != nil {
			return Evidence{}, err
		}
		arts = append(arts, newArtifact{Role: x.Role, Filename: x.Filename, MimeType: x.MimeType, Put: p})
	}
	title := in.Title
	if title == "" {
		title = f.Filename
	}
	plan := in.planFields
	plan.Source = sourceFor(plan.Source, f.FinalURL)
	ev := newEvidence{
		CaseID: in.CaseID, Kind: "file", Title: title, Description: in.Description, planFields: plan, URL: f.FinalURL,
		AcquisitionMethod: method, AcquiredAt: f.FetchedAt, Location: location, Tags: in.Tags, SnapshotOf: in.SnapshotOf,
	}
	var evID string
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		id, ref, err := s.insertEvidence(ctx, tx, ev, arts)
		if err != nil {
			return err
		}
		evID = id
		details["exhibit"] = ref
		details["requested_url"] = f.RequestedURL
		details["final_url"] = f.FinalURL
		details["artifacts"] = artifactDetails(arts)
		ev.planFields.addTo(details)
		if in.SnapshotOf != "" {
			details["snapshot_of"] = in.SnapshotOfRef
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: in.CaseID, EvidenceID: id, Action: "evidence.collected", Details: details})
		return err
	})
	if err != nil {
		return Evidence{}, err
	}
	s.KickMetadata()
	list, err := s.queryEvidence(context.WithoutCancel(ctx), "WHERE e.id = $1", evID)
	if err != nil {
		return Evidence{}, err
	}
	return list[0], nil
}

package main

import (
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lumenforensics/lumen/internal/collector"
)

var pairFailures struct {
	sync.Mutex
	n int
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func clientCertSHA(r *http.Request) string {
	if r.TLS == nil || len(r.TLS.PeerCertificates) == 0 {
		return ""
	}
	return collector.CertSHA256(r.TLS.PeerCertificates[0].Raw)
}

func (a *app) routes() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	m.HandleFunc("POST /v1/pair", a.pair)
	m.HandleFunc("GET /v1/status", a.authorize(a.status))
	m.HandleFunc("POST /v1/unpair", a.authorize(a.unpairHandler))
	m.HandleFunc("PUT /v1/monitors/{id}", a.authorize(a.putMonitor))
	m.HandleFunc("DELETE /v1/monitors/{id}", a.authorize(a.deleteMonitor))
	m.HandleFunc("POST /v1/monitors/{id}/check", a.authorize(a.checkNow))
	m.HandleFunc("GET /v1/sync", a.authorize(a.sync))
	m.HandleFunc("GET /v1/staged/{id}", a.authorize(a.getStaged))
	m.HandleFunc("POST /v1/sync/ack", a.authorize(a.ack))
	return m
}

// authorize admits only the paired Lumen, identified by its pinned client certificate.
func (a *app) authorize(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := a.loadIdentity(r.Context())
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		got := clientCertSHA(r)
		if !id.paired() || got == "" || !collector.EqualMAC(got, id.LumenCert) {
			writeErr(w, http.StatusUnauthorized, "this collector is not paired with this Lumen")
			return
		}
		next(w, r)
	}
}

func (a *app) pair(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	pairFailures.Lock()
	locked := pairFailures.n >= 10
	pairFailures.Unlock()
	if locked {
		writeErr(w, http.StatusTooManyRequests, "too many wrong pairing codes; restart the collector to try again")
		return
	}
	id, err := a.loadIdentity(ctx)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	if id.paired() {
		writeErr(w, http.StatusConflict, "this collector is already paired; run `lumen-collector unpair` on the server to pair it again")
		return
	}
	var req collector.PairRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeErr(w, 400, "invalid request")
		return
	}
	cert := clientCertSHA(r)
	if cert == "" || cert != req.ClientCertSHA || req.ServerCertSHA != id.CertSHA || len(req.X25519Pub) != 32 || len(req.Nonce) < 16 ||
		!collector.EqualMAC(req.MAC, collector.PairMAC(id.Code, req.MACFields()...)) {
		pairFailures.Lock()
		pairFailures.n++
		pairFailures.Unlock()
		slog.Warn("pairing attempt rejected", "remote", r.RemoteAddr)
		writeErr(w, http.StatusForbidden, "wrong pairing code")
		return
	}
	if _, err := a.db.Exec(ctx, `UPDATE identity SET lumen_name=$1, lumen_cert_sha256=$2, lumen_x25519_pub=$3, paired_at=now(), pairing_code=NULL WHERE id=1`,
		req.LumenName, cert, req.X25519Pub); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	resp := collector.PairResponse{CollectorID: id.CollectorID, Name: id.Name, Ed25519Pub: []byte(id.Priv.Public().(ed25519.PublicKey)), ServerCertSHA: id.CertSHA}
	resp.MAC = collector.PairMAC(id.Code, resp.MACFields(req.Nonce)...)
	slog.Info("paired", "lumen", req.LumenName, "client_certificate_sha256", cert)
	writeJSON(w, 200, resp)
}

func (a *app) status(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id, _ := a.loadIdentity(ctx)
	info := collector.CollectorInfo{CollectorID: id.CollectorID, Name: id.Name, Version: version, Now: time.Now().UTC(), Proxy: a.proxy != ""}
	a.db.QueryRow(ctx, `SELECT count(*) FROM monitors`).Scan(&info.Monitors)
	a.db.QueryRow(ctx, `SELECT count(*) FROM checks WHERE acked_at IS NULL`).Scan(&info.Pending)
	a.db.QueryRow(ctx, `SELECT COALESCE(sum(length(sealed)),0) FROM staged`).Scan(&info.StagedBytes)
	writeJSON(w, 200, info)
}

func (a *app) unpairHandler(w http.ResponseWriter, r *http.Request) {
	if err := a.unpair(r.Context()); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	slog.Info("unpaired by Lumen")
	w.WriteHeader(http.StatusNoContent)
}

func monitorID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if _, err := uuid.Parse(id); err != nil {
		writeErr(w, 404, "not found")
		return "", false
	}
	return id, true
}

func (a *app) putMonitor(w http.ResponseWriter, r *http.Request) {
	id, ok := monitorID(w, r)
	if !ok {
		return
	}
	var spec collector.MonitorSpec
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&spec); err != nil {
		writeErr(w, 400, "invalid monitor")
		return
	}
	if err := validateSpec(&spec); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	// A changed target or selector starts a new baseline.
	_, err := a.db.Exec(r.Context(), `INSERT INTO monitors (id, kind, url, interval_seconds, selector, ignore_patterns, paused)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT (id) DO UPDATE SET kind=EXCLUDED.kind, url=EXCLUDED.url, interval_seconds=EXCLUDED.interval_seconds,
		  selector=EXCLUDED.selector, ignore_patterns=EXCLUDED.ignore_patterns, paused=EXCLUDED.paused, updated_at=now(),
		  last_sha256 = CASE WHEN monitors.url<>EXCLUDED.url OR monitors.selector<>EXCLUDED.selector OR monitors.ignore_patterns<>EXCLUDED.ignore_patterns
		                     THEN NULL ELSE monitors.last_sha256 END,
		  next_check_at = CASE WHEN monitors.paused AND NOT EXCLUDED.paused THEN now() ELSE monitors.next_check_at END`,
		id, spec.Kind, spec.URL, spec.IntervalSeconds, spec.Selector, spec.IgnorePatterns, spec.Paused)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) deleteMonitor(w http.ResponseWriter, r *http.Request) {
	id, ok := monitorID(w, r)
	if !ok {
		return
	}
	a.db.Exec(r.Context(), `DELETE FROM monitors WHERE id=$1`, id)
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) checkNow(w http.ResponseWriter, r *http.Request) {
	id, ok := monitorID(w, r)
	if !ok {
		return
	}
	tag, err := a.db.Exec(r.Context(), `UPDATE monitors SET next_check_at=now() WHERE id=$1`, id)
	if err != nil || tag.RowsAffected() == 0 {
		writeErr(w, 404, "monitor not found on the collector")
		return
	}
	select {
	case wake <- struct{}{}:
	default:
	}
	w.WriteHeader(http.StatusAccepted)
}

func (a *app) sync(w http.ResponseWriter, r *http.Request) {
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	limit := 50
	rows, err := a.db.Query(r.Context(), `SELECT seq, payload, signature FROM checks WHERE seq > $1 AND acked_at IS NULL ORDER BY seq LIMIT $2`, after, limit+1)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	batch := collector.SyncBatch{Checks: []collector.SignedCheck{}}
	for rows.Next() {
		var c collector.SignedCheck
		if err := rows.Scan(&c.Seq, &c.Payload, &c.Signature); err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		batch.Checks = append(batch.Checks, c)
	}
	if len(batch.Checks) > limit {
		batch.Checks, batch.More = batch.Checks[:limit], true
	}
	writeJSON(w, 200, batch)
}

func (a *app) getStaged(w http.ResponseWriter, r *http.Request) {
	id, ok := monitorID(w, r)
	if !ok {
		return
	}
	var sealed []byte
	err := a.db.QueryRow(r.Context(), `SELECT sealed FROM staged WHERE id=$1`, id).Scan(&sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		writeErr(w, 404, "staged capture not found (already delivered?)")
		return
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Write(sealed)
}

// ack marks checks up to seq as stored by Lumen and deletes their sealed captures.
func (a *app) ack(w http.ResponseWriter, r *http.Request) {
	var in struct {
		UpTo int64 `json:"up_to"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<12)).Decode(&in); err != nil {
		writeErr(w, 400, "invalid request")
		return
	}
	err := pgx.BeginFunc(r.Context(), a.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `DELETE FROM staged WHERE id IN (SELECT staged_id FROM checks WHERE seq <= $1 AND staged_id IS NOT NULL)`, in.UpTo); err != nil {
			return err
		}
		_, err := tx.Exec(r.Context(), `UPDATE checks SET acked_at=now() WHERE seq <= $1 AND acked_at IS NULL`, in.UpTo)
		return err
	})
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

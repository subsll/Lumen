package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const dehashedProvider = "dehashed"

// integrationProviders are the sources Lumen can query.
var integrationProviders = map[string]bool{dehashedProvider: true}

type Integration struct {
	Provider  string    `json:"provider"`
	KeyHint   string    `json:"key_hint"`
	UpdatedAt time.Time `json:"updated_at"`
}

// listIntegrations returns the connected integrations, never their keys.
func (s *Server) listIntegrations(w http.ResponseWriter, r *http.Request) {
	rows, err := s.DB.Query(r.Context(), `SELECT provider, key_hint, updated_at FROM integrations ORDER BY provider`)
	if err != nil {
		writeErr(w, err)
		return
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Integration])
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"items": list})
}

// integrationKey returns a provider's API key, decrypted by the vault.
func (s *Server) integrationKey(ctx context.Context, provider string) (string, error) {
	var sha string
	err := s.DB.QueryRow(ctx, `SELECT key_sha256 FROM integrations WHERE provider=$1`, provider).Scan(&sha)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", badRequest("DeHashed is not connected; add an API key under Integrations")
	}
	if err != nil {
		return "", err
	}
	rc, err := s.Vault.Get(ctx, sha)
	if err != nil {
		return "", err
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, 4096))
	return strings.TrimSpace(string(b)), err
}

func (s *Server) setIntegrationKey(w http.ResponseWriter, r *http.Request) {
	provider := r.PathValue("provider")
	if !integrationProviders[provider] {
		writeErr(w, errNotFound)
		return
	}
	var in struct {
		APIKey string `json:"api_key"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	key := strings.TrimSpace(in.APIKey)
	if len(key) < 16 || len(key) > 512 || strings.ContainsFunc(key, func(c rune) bool { return c <= ' ' || c > '~' }) {
		writeErr(w, badRequest("that does not look like a DeHashed API key"))
		return
	}
	ctx := r.Context()
	// Check the key works before keeping it.
	account, err := dehashedInfo(ctx, key)
	if err != nil {
		writeErr(w, err)
		return
	}
	put, err := s.Vault.Put(ctx, strings.NewReader(key))
	if err != nil {
		writeErr(w, err)
		return
	}
	hint := "…" + key[len(key)-4:]
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO integrations (provider, key_sha256, key_hint) VALUES ($1,$2,$3)
			ON CONFLICT (provider) DO UPDATE SET key_sha256=EXCLUDED.key_sha256, key_hint=EXCLUDED.key_hint, updated_at=now()`,
			provider, put.SHA256, hint); err != nil {
			return err
		}
		_, err := s.record(ctx, tx, eventInput{Action: "integration.connected", Details: map[string]any{"provider": provider, "key_hint": hint}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, account)
}

func (s *Server) removeIntegrationKey(w http.ResponseWriter, r *http.Request) {
	provider := r.PathValue("provider")
	ctx := r.Context()
	err := s.inTx(ctx, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `DELETE FROM integrations WHERE provider=$1`, provider)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{Action: "integration.disconnected", Details: map[string]any{"provider": provider}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// integrationAccount reports the credits left on the connected account.
func (s *Server) integrationAccount(w http.ResponseWriter, r *http.Request) {
	provider := r.PathValue("provider")
	if !integrationProviders[provider] {
		writeErr(w, errNotFound)
		return
	}
	key, err := s.integrationKey(r.Context(), provider)
	if err != nil {
		writeErr(w, err)
		return
	}
	account, err := dehashedInfo(r.Context(), key)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, account)
}

// ---- breach checks ----

type BreachCheck struct {
	ID           string          `json:"id"`
	EvidenceID   string          `json:"evidence_id"`
	Provider     string          `json:"provider"`
	SelectorType string          `json:"selector_type"`
	Selector     string          `json:"selector"`
	Total        int             `json:"total"`
	RecordsRead  int             `json:"records_read"`
	Accounts     int             `json:"accounts"`
	Sources      json.RawMessage `json:"sources"`
	// RecordsSHA256 is the vault address of the records, empty when there are none.
	RecordsSHA256 string    `json:"records_sha256"`
	CreatedAt     time.Time `json:"created_at"`
}

func (s *Server) loadBreachChecks(ctx context.Context, evidenceID string) ([]BreachCheck, error) {
	rows, err := s.DB.Query(ctx, `SELECT id, evidence_id, provider, selector_type, selector, total, records_read,
		accounts, sources, records_sha256, created_at FROM breach_checks WHERE evidence_id=$1 ORDER BY created_at DESC, id`, evidenceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[BreachCheck])
}

func (s *Server) listBreachChecks(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	list, err := s.loadBreachChecks(r.Context(), id)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"items": list})
}

// breachRecords returns the records a check found.
func (s *Server) breachRecords(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	var sha string
	if err := s.DB.QueryRow(ctx, `SELECT records_sha256 FROM breach_checks WHERE id=$1`, id).Scan(&sha); err != nil {
		writeErr(w, err)
		return
	}
	if sha == "" {
		writeJSON(w, 200, map[string]any{"items": []BreachRecord{}})
		return
	}
	b, err := s.vaultBytes(ctx, sha)
	if err != nil {
		writeErr(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]any{"items": json.RawMessage(b)})
}

func (s *Server) vaultBytes(ctx context.Context, sha string) ([]byte, error) {
	rc, err := s.Vault.Get(ctx, sha)
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(rc)
}

// Only the start of a file is searched for addresses, so opening a large
// exhibit stays quick.
const selectorScanBytes = 2 << 20

// evidenceSelectors lists the email addresses and domains found in an exhibit's
// details and readable text. Nothing leaves Lumen here.
func (s *Server) evidenceSelectors(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	list, err := s.queryEvidence(ctx, "WHERE e.id = $1", id)
	if err != nil {
		writeErr(w, err)
		return
	}
	if len(list) == 0 {
		writeErr(w, errNotFound)
		return
	}
	e := list[0]
	// The address of a page comes first: it is what was captured.
	texts := []string{e.Title, e.KeyInfo, e.URL, e.Source, e.Description, strings.Join(e.Tags, "\n")}
	arts, err := s.loadArtifacts(ctx, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	for _, a := range arts {
		if a.Role != "html" && !(a.Role == "original" && textLike(a.MimeType)) {
			continue
		}
		rc, err := s.Vault.Get(ctx, a.SHA256)
		if err != nil {
			writeErr(w, err)
			return
		}
		raw, err := io.ReadAll(io.LimitReader(rc, selectorScanBytes))
		rc.Close()
		if err != nil {
			writeErr(w, err)
			return
		}
		if a.Role == "html" {
			texts = append(texts, visibleText(raw))
		} else {
			texts = append(texts, string(raw))
		}
	}
	writeJSON(w, 200, map[string]any{"items": findSelectors(texts...)})
}

func (s *Server) checkBreaches(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Selector string `json:"selector"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	sel, err := parseSelector(in.Selector)
	if err != nil {
		writeErr(w, err)
		return
	}
	// A search costs a credit, so finish and record it even if the browser leaves.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Minute)
	defer cancel()
	list, err := s.queryEvidence(ctx, "WHERE e.id = $1", id)
	if err != nil {
		writeErr(w, err)
		return
	}
	if len(list) == 0 {
		writeErr(w, errNotFound)
		return
	}
	e := list[0]
	key, err := s.integrationKey(ctx, dehashedProvider)
	if err != nil {
		writeErr(w, err)
		return
	}
	res, err := dehashedSearch(ctx, key, sel)
	if err != nil {
		writeErr(w, err)
		return
	}
	sources, err := json.Marshal(res.Sources)
	if err != nil {
		writeErr(w, err)
		return
	}
	c := BreachCheck{
		ID: uuid.NewString(), EvidenceID: id, Provider: dehashedProvider, SelectorType: sel.Type, Selector: sel.Value,
		Total: res.Total, RecordsRead: res.Read, Accounts: res.Accounts, Sources: sources,
	}
	if len(res.Records) > 0 {
		records, err := json.Marshal(res.Records)
		if err != nil {
			writeErr(w, err)
			return
		}
		put, err := s.Vault.Put(ctx, bytes.NewReader(records))
		if err != nil {
			writeErr(w, err)
			return
		}
		c.RecordsSHA256 = put.SHA256
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		// Read back what is stored, so the recorded hash can be checked later.
		if err := tx.QueryRow(ctx, `INSERT INTO breach_checks (id, evidence_id, provider, selector_type, selector, total,
			records_read, accounts, sources, records_sha256) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING sources, created_at`,
			c.ID, c.EvidenceID, c.Provider, c.SelectorType, c.Selector, c.Total, c.RecordsRead, c.Accounts, c.Sources, c.RecordsSHA256).
			Scan(&c.Sources, &c.CreatedAt); err != nil {
			return err
		}
		hash := sha256.Sum256(c.Sources)
		_, err := s.record(ctx, tx, eventInput{CaseID: e.CaseID, EvidenceID: id, Action: "evidence.breach_checked", Details: map[string]any{
			"exhibit": e.ExhibitRef, "provider": c.Provider, "check_id": c.ID, "selector_type": c.SelectorType, "selector": c.Selector,
			"records": c.Total, "records_read": c.RecordsRead, "sources": len(res.Sources), "sources_sha256": hex.EncodeToString(hash[:]),
			"records_sha256": c.RecordsSHA256,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, map[string]any{"check": c, "credits": res.Credits})
}

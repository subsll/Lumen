package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type captureResponse struct {
	RequestedURL string          `json:"requested_url"`
	FinalURL     string          `json:"final_url"`
	Title        string          `json:"title"`
	StartedAt    time.Time       `json:"started_at"`
	CompletedAt  time.Time       `json:"completed_at"`
	Browser      string          `json:"browser"`
	UserAgent    string          `json:"user_agent"`
	Viewport     string          `json:"viewport"`
	Redirects    json.RawMessage `json:"redirects"`
	HTTP         json.RawMessage `json:"http"`
	TLS          json.RawMessage `json:"tls"`
	DNS          json.RawMessage `json:"dns"`
	Tool         string          `json:"tool"`
	Screenshot   []byte          `json:"screenshot_png"`
	HTML         []byte          `json:"html"`
	MHTML        []byte          `json:"mhtml"`
	DNSZone      []byte          `json:"dns_zone"`
}

func slugHost(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" {
		return "capture"
	}
	return strings.ReplaceAll(u.Hostname(), ".", "_")
}

type captureRequest struct {
	CaseID      string
	URL         string
	Title       string
	Description string
	Tags        []string
	planFields
	// SnapshotOf is the first capture of the series when this is a repeat capture.
	SnapshotOf string
	// SnapshotOfRef is that capture's exhibit reference, for the custody record.
	SnapshotOfRef string
}

// extraArtifact is an additional file stored with a capture (e.g. extracted data
// or the collector's signed record).
type extraArtifact struct {
	Role, Filename, MimeType string
	Data                     []byte
}

// storeOptions customise how a capture is registered (used by the collector ingest).
type storeOptions struct {
	Action            string
	AcquisitionMethod string
	Location          string
	Extra             []extraArtifact
	Meta              map[string]any // added to the metadata record
	Details           map[string]any // added to the custody details
}

func (s *Server) captureWeb(w http.ResponseWriter, r *http.Request) {
	caseID, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		URL         string   `json:"url"`
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Tags        []string `json:"tags"`
		planFields
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if strings.TrimSpace(in.URL) == "" {
		writeErr(w, badRequest("url is required"))
		return
	}
	plan, err := in.planFields.clean()
	if err != nil {
		writeErr(w, err)
		return
	}
	ev, err := s.runCapture(r.Context(), captureRequest{CaseID: caseID, URL: in.URL, Title: in.Title, Description: in.Description, Tags: in.Tags, planFields: plan})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, ev)
}

// recaptureWeb captures the same page again as a new snapshot in the series of
// an existing web capture. The earlier snapshots are never changed.
func (s *Server) recaptureWeb(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Description string `json:"description"`
	}
	if r.ContentLength != 0 {
		if err := decode(r, &in); err != nil {
			writeErr(w, err)
			return
		}
	}
	ctx := r.Context()
	root, err := s.snapshotRoot(ctx, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	var (
		caseID, kind, title, address, requested string
		tags                                    []string
		number                                  int
		caseRef                                 string
	)
	err = s.DB.QueryRow(ctx, `SELECT e.case_id, e.kind, e.title, e.url, COALESCE(e.capture->>'requested_url', ''), e.tags, e.number, c.reference
		FROM evidence e JOIN cases c ON c.id = e.case_id WHERE e.id=$1`, root).
		Scan(&caseID, &kind, &title, &address, &requested, &tags, &number, &caseRef)
	if err != nil {
		writeErr(w, err)
		return
	}
	if kind != "web_capture" {
		writeErr(w, badRequest("only web captures can be captured again"))
		return
	}
	target := requested
	if target == "" {
		target = address
	}
	plan, err := s.seriesPlan(ctx, root)
	if err != nil {
		writeErr(w, err)
		return
	}
	ev, err := s.runCapture(ctx, captureRequest{
		CaseID: caseID, URL: target, Title: title, Description: strings.TrimSpace(in.Description), Tags: tags,
		planFields: plan, SnapshotOf: root, SnapshotOfRef: exhibitRef(caseRef, number),
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, ev)
}

// seriesPlan returns the collection plan fields a new capture takes over from the
// first one in its series: the task and the source. Key info and rating are
// judgements about one capture, so they start empty.
func (s *Server) seriesPlan(ctx context.Context, root string) (planFields, error) {
	var p planFields
	err := s.DB.QueryRow(ctx, `SELECT task, source FROM evidence WHERE id=$1`, root).Scan(&p.Task, &p.Source)
	if isWebURL(p.Source) {
		p.Source = "" // registered before sources and addresses were separate
	}
	return p, err
}

// snapshotRoot returns the first capture of the series that evidence id belongs to.
func (s *Server) snapshotRoot(ctx context.Context, id string) (string, error) {
	var root string
	err := s.DB.QueryRow(ctx, `SELECT COALESCE(snapshot_of, id) FROM evidence WHERE id=$1`, id).Scan(&root)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errNotFound
	}
	return root, err
}

// listSnapshots returns every capture in the series of evidence id, oldest first,
// with artifacts and network context, so any two can be compared.
func (s *Server) listSnapshots(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	root, err := s.snapshotRoot(ctx, id)
	if err != nil {
		writeErr(w, err)
		return
	}
	list, err := s.queryEvidence(ctx, "WHERE e.id = $1 OR e.snapshot_of = $1 ORDER BY e.acquired_at, e.number", root)
	if err != nil {
		writeErr(w, err)
		return
	}
	for i := range list {
		if list[i].Artifacts, err = s.loadArtifacts(ctx, list[i].ID); err != nil {
			writeErr(w, err)
			return
		}
		var capture []byte
		if err := s.DB.QueryRow(ctx, `SELECT capture::text FROM evidence WHERE id=$1`, list[i].ID).Scan(&capture); err != nil {
			writeErr(w, err)
			return
		}
		list[i].Capture = capture
	}
	writeJSON(w, 200, map[string]any{"root_id": root, "items": list})
}

// runCapture has the capture service load the page, seals every artifact in the
// vault, and registers the bundle as one exhibit.
func (s *Server) runCapture(ctx context.Context, in captureRequest) (Evidence, error) {
	cap, err := s.fetchCapture(ctx, in.URL)
	if err != nil {
		return Evidence{}, err
	}
	return s.storeCapture(ctx, in, cap, storeOptions{})
}

// fetchCapture asks the local capture service to load url.
func (s *Server) fetchCapture(ctx context.Context, target string) (captureResponse, error) {
	body, _ := json.Marshal(map[string]string{"url": strings.TrimSpace(target)})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, s.CaptureURL+"/v1/capture", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.HTTP.Do(req)
	if err != nil {
		return captureResponse{}, &apiError{http.StatusBadGateway, "capture service unreachable: " + err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return captureResponse{}, &apiError{http.StatusBadGateway, strings.TrimSpace(string(msg))}
	}
	var cap captureResponse
	err = json.NewDecoder(resp.Body).Decode(&cap)
	return cap, err
}

// storeCapture seals every artifact of a capture in the vault and registers the
// bundle as one exhibit.
func (s *Server) storeCapture(ctx context.Context, in captureRequest, cap captureResponse, opt storeOptions) (Evidence, error) {

	stamp := cap.CompletedAt.UTC().Format("20060102T150405Z")
	base := slugHost(cap.FinalURL) + "_" + stamp
	arts := []newArtifact{}
	for _, a := range []struct {
		role, name, mime string
		data             []byte
	}{
		{"screenshot", base + ".png", "image/png", cap.Screenshot},
		{"html", base + ".html", "text/html; charset=utf-8", cap.HTML},
		{"mhtml", base + ".mhtml", "multipart/related", cap.MHTML},
		{"dns", base + ".dns.txt", "text/plain; charset=utf-8", cap.DNSZone},
	} {
		if len(a.data) == 0 && a.role == "dns" {
			continue
		}
		put, err := s.Vault.Put(ctx, bytes.NewReader(a.data))
		if err != nil {
			return Evidence{}, err
		}
		arts = append(arts, newArtifact{Role: a.role, Filename: a.name, MimeType: a.mime, Put: put})
	}
	for _, x := range opt.Extra {
		put, err := s.Vault.Put(ctx, bytes.NewReader(x.Data))
		if err != nil {
			return Evidence{}, err
		}
		arts = append(arts, newArtifact{Role: x.Role, Filename: base + x.Filename, MimeType: x.MimeType, Put: put})
	}

	// The metadata record binds the bundle: it lists the hashes of every other
	// artifact, and is itself hashed and stored.
	meta := map[string]any{
		"lumen_capture_format": 1,
		"requested_url":        cap.RequestedURL,
		"final_url":            cap.FinalURL,
		"title":                cap.Title,
		"started_at":           cap.StartedAt,
		"completed_at":         cap.CompletedAt,
		"browser":              cap.Browser,
		"user_agent":           cap.UserAgent,
		"viewport":             cap.Viewport,
		"tool":                 cap.Tool,
		"redirects":            cap.Redirects,
		"http":                 cap.HTTP,
		"tls":                  cap.TLS,
		"dns":                  cap.DNS,
		"artifacts":            artifactDetails(arts),
	}
	if in.SnapshotOf != "" {
		meta["snapshot_of"] = map[string]string{"evidence_id": in.SnapshotOf, "exhibit": in.SnapshotOfRef}
	}
	for k, v := range opt.Meta {
		meta[k] = v
	}
	metaJSON, _ := json.MarshalIndent(meta, "", "  ")
	put, err := s.Vault.Put(ctx, bytes.NewReader(metaJSON))
	if err != nil {
		return Evidence{}, err
	}
	arts = append(arts, newArtifact{Role: "metadata", Filename: base + ".metadata.json", MimeType: "application/json", Put: put})

	summary, _ := json.Marshal(map[string]any{
		"requested_url": cap.RequestedURL, "final_url": cap.FinalURL, "title": cap.Title,
		"started_at": cap.StartedAt, "completed_at": cap.CompletedAt, "browser": cap.Browser,
		"user_agent": cap.UserAgent, "viewport": cap.Viewport, "redirects": cap.Redirects,
		"http": cap.HTTP, "tls": cap.TLS, "dns": cap.DNS,
	})

	title := strings.TrimSpace(in.Title)
	if title == "" {
		title = cap.Title
	}
	if title == "" {
		title = cap.FinalURL
	}
	method := fmt.Sprintf("%s (%s)", cap.Tool, cap.Browser)
	if opt.AcquisitionMethod != "" {
		method = opt.AcquisitionMethod
	}
	location := "Lumen Vault (encrypted)"
	if opt.Location != "" {
		location = opt.Location
	}
	plan := in.planFields
	plan.Source = sourceFor(plan.Source, cap.FinalURL)
	ev := newEvidence{
		CaseID: in.CaseID, Kind: "web_capture", Title: title,
		Description:       strings.TrimSpace(in.Description),
		planFields:        plan,
		URL:               cap.FinalURL,
		AcquisitionMethod: method,
		AcquiredAt:        cap.CompletedAt,
		Location:          location,
		Tags:              in.Tags,
		Capture:           summary,
		SnapshotOf:        in.SnapshotOf,
	}
	action := "evidence.captured"
	if in.SnapshotOf != "" {
		action = "evidence.recaptured"
	}
	if opt.Action != "" {
		action = opt.Action
	}
	var evID string
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		id, ref, err := s.insertEvidence(ctx, tx, ev, arts)
		if err != nil {
			return err
		}
		evID = id
		details := map[string]any{
			"exhibit": ref, "requested_url": cap.RequestedURL, "final_url": cap.FinalURL,
			"started_at": cap.StartedAt, "completed_at": cap.CompletedAt, "browser": cap.Browser,
			"artifacts": artifactDetails(arts),
		}
		ev.planFields.addTo(details)
		if in.SnapshotOf != "" {
			details["snapshot_of"] = in.SnapshotOfRef
		}
		for k, v := range opt.Details {
			details[k] = v
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: in.CaseID, EvidenceID: id, Action: action, Details: details})
		return err
	})
	if err != nil {
		return Evidence{}, err
	}
	list, err := s.queryEvidence(context.WithoutCancel(ctx), "WHERE e.id = $1", evID)
	if err != nil {
		return Evidence{}, err
	}
	return list[0], nil
}

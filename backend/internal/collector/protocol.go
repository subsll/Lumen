// Package collector holds what Lumen and a Lumen Collector share: the wire
// protocol, pairing, signatures and the sealed-box encryption that keeps staged
// captures unreadable on the collector.
//
// Trust model:
//   - Pairing binds both sides with a one-time code shown by the collector. Both
//     sides prove knowledge of the code with an HMAC over their keys, so a
//     machine in the middle cannot pair in either direction.
//   - After pairing they speak mutual TLS with pinned self-signed certificates.
//   - The collector signs every check record (Ed25519) when it is made, and
//     seals every capture for Lumen (X25519 + HKDF-SHA256 + AES-256-GCM), so the
//     collector can hold captures but never read them back.
package collector

import (
	"time"
)

const ProtocolVersion = 1

// Monitor kinds.
const (
	KindWeb  = "web"
	KindFile = "file"
)

// Check outcomes.
const (
	OutcomeBaseline     = "baseline"     // first check: the starting point
	OutcomeUnchanged    = "unchanged"    // same content as the previous check
	OutcomeChanged      = "changed"      // content differs from the previous check
	OutcomeRemoved      = "removed"      // 404/410, confirmed by a second request
	OutcomeRestored     = "restored"     // reachable again after being removed
	OutcomeInconclusive = "inconclusive" // login wall, captcha, rate limit: nothing can be concluded
	OutcomeError        = "error"        // network or capture failure
)

// MonitorSpec is what Lumen asks the collector to watch.
type MonitorSpec struct {
	ID              string   `json:"id"`
	Kind            string   `json:"kind"`
	URL             string   `json:"url"`
	IntervalSeconds int      `json:"interval_seconds"`
	Selector        string   `json:"selector,omitempty"`
	IgnorePatterns  []string `json:"ignore_patterns,omitempty"`
	Paused          bool     `json:"paused"`
}

// CaptureRef points at a sealed capture staged on the collector.
type CaptureRef struct {
	ID     string `json:"id"`
	SHA256 string `json:"sha256"` // of the plaintext bundle
	Size   int64  `json:"size"`   // of the plaintext bundle
}

// Check is one observation. It is signed as JSON exactly as sent, so Lumen
// verifies the bytes the collector produced.
type Check struct {
	V              int         `json:"v"`
	ID             string      `json:"id"`
	MonitorID      string      `json:"monitor_id"`
	CollectorID    string      `json:"collector_id"`
	Kind           string      `json:"kind"`
	URL            string      `json:"url"`
	CheckedAt      time.Time   `json:"checked_at"`
	Outcome        string      `json:"outcome"`
	HTTPStatus     int         `json:"http_status,omitempty"`
	FinalURL       string      `json:"final_url,omitempty"`
	Title          string      `json:"title,omitempty"`
	ContentSHA256  string      `json:"content_sha256,omitempty"` // normalised visible text (web) or file bytes (file)
	PrevSHA256     string      `json:"prev_sha256,omitempty"`
	ContentChars   int         `json:"content_chars,omitempty"`
	LinesAdded     int         `json:"lines_added,omitempty"`
	LinesRemoved   int         `json:"lines_removed,omitempty"`
	Reason         string      `json:"reason,omitempty"` // why inconclusive or error
	Method         string      `json:"method"`           // "public" for now; sessions come later
	Extractor      string      `json:"extractor,omitempty"`
	CollectorAgent string      `json:"collector_agent"`
	Capture        *CaptureRef `json:"capture,omitempty"`
}

// SignedCheck is a check as it travels: the exact signed bytes and the signature.
type SignedCheck struct {
	Seq       int64  `json:"seq"`
	Payload   []byte `json:"payload"`   // JSON of Check, base64 on the wire
	Signature []byte `json:"signature"` // Ed25519 over Payload
}

// SyncBatch is what GET /v1/sync returns.
type SyncBatch struct {
	Checks []SignedCheck `json:"checks"`
	More   bool          `json:"more"`
}

// Bundle is the plaintext of a staged capture.
type Bundle struct {
	Check     []byte       `json:"check"`             // the signed Check payload this capture belongs to
	Capture   []byte       `json:"capture,omitempty"` // raw JSON from the capture service (web)
	Extracted []byte       `json:"extracted,omitempty"`
	Embedded  []byte       `json:"embedded,omitempty"`
	File      *FileCapture `json:"file,omitempty"`
}

// FileCapture is a downloaded file and the HTTP context it came with.
type FileCapture struct {
	RequestedURL string            `json:"requested_url"`
	FinalURL     string            `json:"final_url"`
	Status       int               `json:"status"`
	Headers      map[string]string `json:"headers"`
	MimeType     string            `json:"mime_type"`
	Filename     string            `json:"filename"`
	FetchedAt    time.Time         `json:"fetched_at"`
	Data         []byte            `json:"data"`
}

// CollectorInfo is returned by GET /v1/status.
type CollectorInfo struct {
	CollectorID string    `json:"collector_id"`
	Name        string    `json:"name"`
	Version     string    `json:"version"`
	Monitors    int       `json:"monitors"`
	Pending     int       `json:"pending"`
	StagedBytes int64     `json:"staged_bytes"`
	Now         time.Time `json:"now"`
	Proxy       bool      `json:"proxy"`
}

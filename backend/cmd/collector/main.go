// Lumen Collector: runs monitors around the clock on a server, away from the
// investigator's own machine and IP address. It checks web pages and files on a
// schedule, captures them when something changes, signs every observation, and
// seals every capture so only the paired Lumen can open it.
//
// Usage:
//
//	lumen-collector                 run the service
//	lumen-collector pairing-code    print the current pairing code (or a new one)
//	lumen-collector unpair          forget the paired Lumen and all its monitors
package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lumenforensics/lumen/internal/collector"
)

const version = "1.0.1"

//go:embed migrations/*.sql
var migrations embed.FS

type identity struct {
	CollectorID string
	Name        string
	Priv        ed25519.PrivateKey
	Cert        tls.Certificate
	CertSHA     string
	Code        string
	LumenName   string
	LumenCert   string
	LumenPub    []byte
	PairedAt    *time.Time
}

func (id *identity) paired() bool { return id.LumenCert != "" && len(id.LumenPub) == 32 }

type app struct {
	db         *pgxpool.Pool
	captureURL string
	proxy      string
	fileMax    int64
	http       *http.Client
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := connect(ctx, env("DATABASE_URL", "postgres://collector:collector@localhost:5432/collector"))
	if err != nil {
		fatal("database", err)
	}
	if err := migrate(ctx, db); err != nil {
		fatal("migrate", err)
	}
	a := &app{
		db:         db,
		captureURL: env("CAPTURE_URL", "http://localhost:9100"),
		proxy:      os.Getenv("COLLECTOR_PROXY"),
		fileMax:    100 << 20,
	}
	a.http = a.newFetchClient()

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "pairing-code":
			id, err := a.loadIdentity(ctx)
			if err != nil {
				fatal("identity", err)
			}
			if id.paired() {
				fmt.Printf("Already paired with %q since %s. Run `lumen-collector unpair` first to pair again.\n", id.LumenName, id.PairedAt.Format(time.RFC3339))
				return
			}
			fmt.Println(id.Code)
			return
		case "unpair":
			if err := a.unpair(ctx); err != nil {
				fatal("unpair", err)
			}
			id, _ := a.loadIdentity(ctx)
			fmt.Println("Unpaired. New pairing code:", id.Code)
			return
		default:
			fmt.Fprintln(os.Stderr, "usage: lumen-collector [pairing-code|unpair]")
			os.Exit(2)
		}
	}

	id, err := a.loadIdentity(ctx)
	if err != nil {
		fatal("identity", err)
	}
	if id.paired() {
		slog.Info("paired", "collector_id", id.CollectorID, "lumen", id.LumenName, "since", id.PairedAt)
	} else {
		slog.Info("waiting to be paired: enter this code in Lumen under Settings → Collector",
			"pairing_code", id.Code, "collector_id", id.CollectorID, "certificate_sha256", id.CertSHA)
	}

	go a.runScheduler(ctx)
	go a.runCleanup(ctx)

	addr := env("LISTEN_ADDR", ":9443")
	srv := &http.Server{
		Addr:              addr,
		Handler:           a.routes(),
		ReadHeaderTimeout: 15 * time.Second,
		TLSConfig: &tls.Config{
			MinVersion:   tls.VersionTLS13,
			Certificates: []tls.Certificate{id.Cert},
			ClientAuth:   tls.RequestClientCert, // enforced per route, see authorize
		},
	}
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv.Shutdown(c)
	}()
	slog.Info("lumen collector listening", "addr", addr, "version", version, "proxy", a.proxy != "")
	if err := srv.ListenAndServeTLS("", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fatal("server", err)
	}
}

func fatal(what string, err error) {
	slog.Error(what, "err", err)
	os.Exit(1)
}

func connect(ctx context.Context, url string) (*pgxpool.Pool, error) {
	var last error
	for i := 0; i < 30; i++ {
		pool, err := pgxpool.New(ctx, url)
		if err == nil {
			if err = pool.Ping(ctx); err == nil {
				return pool, nil
			}
			pool.Close()
		}
		last = err
		time.Sleep(2 * time.Second)
	}
	return nil, fmt.Errorf("database unavailable: %w", last)
}

func migrate(ctx context.Context, db *pgxpool.Pool) error {
	if _, err := db.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	names, _ := fs.Glob(migrations, "migrations/*.sql")
	sort.Strings(names)
	for _, name := range names {
		var exists bool
		if err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name=$1)`, name).Scan(&exists); err != nil {
			return err
		}
		if exists {
			continue
		}
		sql, _ := migrations.ReadFile(name)
		if err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			_, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name) VALUES ($1)`, name)
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

// loadIdentity returns the collector's keys, creating them on first start.
func (a *app) loadIdentity(ctx context.Context) (*identity, error) {
	var (
		id                         identity
		priv                       []byte
		certPEM, keyPEM            string
		code, lumenName, lumenCert *string
	)
	err := a.db.QueryRow(ctx, `SELECT collector_id, name, ed25519_priv, tls_cert, tls_key, pairing_code, lumen_name,
		lumen_cert_sha256, lumen_x25519_pub, paired_at FROM identity WHERE id=1`).
		Scan(&id.CollectorID, &id.Name, &priv, &certPEM, &keyPEM, &code, &lumenName, &lumenCert, &id.LumenPub, &id.PairedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		_, p, _ := ed25519.GenerateKey(rand.Reader)
		pubHash := sha256.Sum256(p.Public().(ed25519.PublicKey))
		cid := "col_" + hex.EncodeToString(pubHash[:8])
		c, k, err := collector.NewSelfSignedCert(cid)
		if err != nil {
			return nil, err
		}
		name := env("COLLECTOR_NAME", "Lumen Collector")
		if _, err := a.db.Exec(ctx, `INSERT INTO identity (id, collector_id, name, ed25519_priv, tls_cert, tls_key, pairing_code)
			VALUES (1,$1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`, cid, name, []byte(p), string(c), string(k), collector.NewPairingCode()); err != nil {
			return nil, err
		}
		return a.loadIdentity(ctx)
	}
	if err != nil {
		return nil, err
	}
	id.Priv = ed25519.PrivateKey(priv)
	if id.Cert, err = tls.X509KeyPair([]byte(certPEM), []byte(keyPEM)); err != nil {
		return nil, err
	}
	id.CertSHA = collector.CertSHA256(id.Cert.Certificate[0])
	if code != nil {
		id.Code = *code
	}
	if lumenName != nil {
		id.LumenName = *lumenName
	}
	if lumenCert != nil {
		id.LumenCert = *lumenCert
	}
	if !id.paired() && id.Code == "" {
		id.Code = collector.NewPairingCode()
		if _, err := a.db.Exec(ctx, `UPDATE identity SET pairing_code=$1 WHERE id=1`, id.Code); err != nil {
			return nil, err
		}
	}
	return &id, nil
}

// unpair forgets Lumen, its monitors and anything still staged for it.
func (a *app) unpair(ctx context.Context) error {
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		for _, q := range []string{
			`UPDATE identity SET lumen_name=NULL, lumen_cert_sha256=NULL, lumen_x25519_pub=NULL, paired_at=NULL, pairing_code=NULL WHERE id=1`,
			`DELETE FROM monitors`, `DELETE FROM checks`, `DELETE FROM staged`,
		} {
			if _, err := tx.Exec(ctx, q); err != nil {
				return err
			}
		}
		return nil
	})
}

// runCleanup removes acknowledged check records after a week.
func (a *app) runCleanup(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		a.db.Exec(ctx, `DELETE FROM checks WHERE acked_at < now() - interval '7 days'`)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

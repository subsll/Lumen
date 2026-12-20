package collector

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base32"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"
)

// ---- sealed boxes ----

const sealInfo = "lumen-collector-seal-v1"

// Seal encrypts plaintext so only the holder of the X25519 private key for pub
// can read it. Layout: ephemeral public key (32) | nonce (12) | AES-GCM ciphertext.
func Seal(pub []byte, plaintext []byte) ([]byte, error) {
	rpub, err := ecdh.X25519().NewPublicKey(pub)
	if err != nil {
		return nil, err
	}
	eph, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	shared, err := eph.ECDH(rpub)
	if err != nil {
		return nil, err
	}
	aead, err := sealAEAD(shared, eph.PublicKey().Bytes(), pub)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	out := make([]byte, 0, 32+len(nonce)+len(plaintext)+aead.Overhead())
	out = append(out, eph.PublicKey().Bytes()...)
	out = append(out, nonce...)
	return aead.Seal(out, nonce, plaintext, eph.PublicKey().Bytes()), nil
}

// Open reverses Seal.
func Open(priv []byte, sealed []byte) ([]byte, error) {
	key, err := ecdh.X25519().NewPrivateKey(priv)
	if err != nil {
		return nil, err
	}
	if len(sealed) < 32+12+16 {
		return nil, errors.New("sealed capture is too short")
	}
	epub, err := ecdh.X25519().NewPublicKey(sealed[:32])
	if err != nil {
		return nil, err
	}
	shared, err := key.ECDH(epub)
	if err != nil {
		return nil, err
	}
	aead, err := sealAEAD(shared, sealed[:32], key.PublicKey().Bytes())
	if err != nil {
		return nil, err
	}
	nonce := sealed[32 : 32+aead.NonceSize()]
	pt, err := aead.Open(nil, nonce, sealed[32+aead.NonceSize():], sealed[:32])
	if err != nil {
		return nil, errors.New("sealed capture failed authentication: it was altered or sealed for another Lumen")
	}
	return pt, nil
}

func sealAEAD(shared, ephPub, recipientPub []byte) (cipher.AEAD, error) {
	salt := append(append([]byte{}, ephPub...), recipientPub...)
	key, err := hkdf.Key(sha256.New, shared, salt, sealInfo, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// NewX25519 returns a new private key and its public key.
func NewX25519() (priv, pub []byte, err error) {
	k, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	return k.Bytes(), k.PublicKey().Bytes(), nil
}

// ---- signatures ----

// Sign signs payload with an Ed25519 private key.
func Sign(priv ed25519.PrivateKey, payload []byte) []byte { return ed25519.Sign(priv, payload) }

// Verify checks an Ed25519 signature.
func Verify(pub ed25519.PublicKey, payload, sig []byte) bool {
	return len(pub) == ed25519.PublicKeySize && ed25519.Verify(pub, payload, sig)
}

// ---- pairing ----

// NewPairingCode returns a human-typeable one-time code, e.g. "K7QD-2MXA-P9TR-WC4E".
func NewPairingCode() string {
	b := make([]byte, 10)
	rand.Read(b)
	s := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)[:16]
	return s[0:4] + "-" + s[4:8] + "-" + s[8:12] + "-" + s[12:16]
}

// NormalizeCode makes codes comparable regardless of dashes, spaces and case.
func NormalizeCode(code string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z':
			return r - 'a' + 'A'
		case (r >= 'A' && r <= 'Z') || (r >= '2' && r <= '7'):
			return r
		}
		return -1
	}, code)
}

// PairMAC proves knowledge of the pairing code over the given fields.
func PairMAC(code string, fields ...string) string {
	m := hmac.New(sha256.New, []byte(NormalizeCode(code)))
	for _, f := range fields {
		m.Write([]byte(f))
		m.Write([]byte{0})
	}
	return hex.EncodeToString(m.Sum(nil))
}

// EqualMAC compares two MACs in constant time.
func EqualMAC(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }

// PairRequest is sent by Lumen to POST /v1/pair over TLS with its client certificate.
type PairRequest struct {
	LumenName     string `json:"lumen_name"`
	X25519Pub     []byte `json:"x25519_pub"`
	ClientCertSHA string `json:"client_cert_sha256"`
	ServerCertSHA string `json:"server_cert_sha256"` // what Lumen saw; must match the collector's
	Nonce         string `json:"nonce"`
	MAC           string `json:"mac"`
}

func (p PairRequest) MACFields() []string {
	return []string{"pair-request", p.LumenName, hex.EncodeToString(p.X25519Pub), p.ClientCertSHA, p.ServerCertSHA, p.Nonce}
}

// PairResponse is the collector's answer.
type PairResponse struct {
	CollectorID   string `json:"collector_id"`
	Name          string `json:"name"`
	Ed25519Pub    []byte `json:"ed25519_pub"`
	ServerCertSHA string `json:"server_cert_sha256"`
	MAC           string `json:"mac"`
}

func (p PairResponse) MACFields(nonce string) []string {
	return []string{"pair-response", p.CollectorID, p.Name, hex.EncodeToString(p.Ed25519Pub), p.ServerCertSHA, nonce}
}

// ---- TLS ----

// NewSelfSignedCert creates a P-256 certificate valid for ten years.
func NewSelfSignedCert(commonName string) (certPEM, keyPEM []byte, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	tmpl := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: commonName, Organization: []string{"Lumen"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().AddDate(10, 0, 0),
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{commonName},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, nil, err
	}
	kder, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return nil, nil, err
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}),
		pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: kder}), nil
}

// CertSHA256 is the hex SHA-256 of a DER certificate: the pinned fingerprint.
func CertSHA256(der []byte) string {
	h := sha256.Sum256(der)
	return hex.EncodeToString(h[:])
}

// PinnedClientTLS returns a client TLS config that presents cert and accepts the
// server only if its certificate fingerprint equals pin. An empty pin accepts any
// server certificate (pairing only) and records what was seen in *seen.
func PinnedClientTLS(cert tls.Certificate, pin string, seen *string) *tls.Config {
	return &tls.Config{
		MinVersion:         tls.VersionTLS13,
		Certificates:       []tls.Certificate{cert},
		InsecureSkipVerify: true, // replaced by the pin check below; the certificates are self-signed
		VerifyPeerCertificate: func(raw [][]byte, _ [][]*x509.Certificate) error {
			if len(raw) == 0 {
				return errors.New("collector presented no certificate")
			}
			got := CertSHA256(raw[0])
			if seen != nil {
				*seen = got
			}
			if pin != "" && !EqualMAC(got, pin) {
				return fmt.Errorf("collector certificate changed (expected %s…, got %s…); pair again if this is intended", pin[:12], got[:12])
			}
			return nil
		},
	}
}

package collector

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"testing"
)

func TestSealOpen(t *testing.T) {
	priv, pub, err := NewX25519()
	if err != nil {
		t.Fatal(err)
	}
	msg := bytes.Repeat([]byte("evidence "), 1000)
	sealed, err := Seal(pub, msg)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("evidence")) {
		t.Fatal("plaintext visible in sealed box")
	}
	got, err := Open(priv, sealed)
	if err != nil || !bytes.Equal(got, msg) {
		t.Fatalf("open: %v", err)
	}
	sealed[len(sealed)-1] ^= 1
	if _, err := Open(priv, sealed); err == nil {
		t.Fatal("tampered box opened")
	}
	other, _, _ := NewX25519()
	sealed[len(sealed)-1] ^= 1
	if _, err := Open(other, sealed); err == nil {
		t.Fatal("opened with the wrong key")
	}
}

func TestSignAndPairMAC(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	sig := Sign(priv, []byte("check"))
	if !Verify(pub, []byte("check"), sig) || Verify(pub, []byte("check!"), sig) {
		t.Fatal("signature verification wrong")
	}
	code := NewPairingCode()
	if len(code) != 19 {
		t.Fatalf("code format: %q", code)
	}
	a := PairMAC(code, "x", "y")
	if !EqualMAC(a, PairMAC(" "+code[:4]+code[5:9]+" "+code[10:], "x", "y")) {
		t.Fatal("code normalisation failed")
	}
	if EqualMAC(a, PairMAC(code, "x", "z")) || EqualMAC(a, PairMAC(NewPairingCode(), "x", "y")) {
		t.Fatal("MAC collision")
	}
}

package api

import "testing"

func TestPlanFieldsClean(t *testing.T) {
	p, err := planFields{Task: " T1 ", SourceReliability: " b ", InfoCredibility: "2"}.clean()
	if err != nil || p.Task != "T1" || p.SourceReliability != "B" || p.InfoCredibility != "2" {
		t.Fatalf("got %+v, %v", p, err)
	}
	if _, err := (planFields{}).clean(); err != nil {
		t.Fatalf("an unrated exhibit must be allowed: %v", err)
	}
	for _, bad := range []planFields{{SourceReliability: "G"}, {SourceReliability: "AB"}, {InfoCredibility: "0"}, {InfoCredibility: "7"}} {
		if _, err := bad.clean(); err == nil {
			t.Errorf("%+v was accepted", bad)
		}
	}
}

func TestRatingCode(t *testing.T) {
	for _, c := range [][3]string{{"B", "2", "B2"}, {"", "", ""}, {"A", "", "A–"}, {"", "6", "–6"}} {
		if got := ratingCode(c[0], c[1]); got != c[2] {
			t.Errorf("ratingCode(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

func TestCleanURL(t *testing.T) {
	for _, ok := range []string{"", " https://x.com/a?b=c ", "http://example.onion/"} {
		if _, err := cleanURL(ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"javascript:alert(1)", "example.com", "https://", "https://a b.com", "ftp://x.com"} {
		if _, err := cleanURL(bad); err == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
}

func TestSourceFor(t *testing.T) {
	for _, c := range [][3]string{
		{"", "https://www.Example.com/a", "example.com"},
		{"Local newspaper", "https://example.com", "Local newspaper"},
	} {
		if got := sourceFor(c[0], c[1]); got != c[2] {
			t.Errorf("sourceFor(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

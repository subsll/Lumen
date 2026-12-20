package pagetext

import (
	"encoding/json"
	"strings"
	"testing"
)

const page = `<!DOCTYPE html><html lang="en"><head><title>Profile of Jane</title>
<meta property="og:title" content="Jane Doe (@jane)">
<meta name="description" content="Posts by Jane">
<link rel="canonical" href="https://example.com/jane">
<script type="application/ld+json">{"@type":"ProfilePage","mainEntity":{"@type":"Person","name":"Jane Doe"}}</script>
<script id="__NEXT_DATA__" type="application/json">{"props":{"user":{"id":"123","handle":"jane"}}}</script>
<script>window.__INITIAL_STATE__ = {"a":1};</script>
<script>console.log("not data")</script>
</head><body>
<nav>Home</nav>
<main id="content"><h1>Jane Doe</h1><p class="bio note">Investigator. Posted 3 minutes ago at 14:02</p></main>
<footer>Copyright</footer></body></html>`

func TestSelectedText(t *testing.T) {
	got, err := SelectedText([]byte(page), "#content")
	if err != nil {
		t.Fatal(err)
	}
	if got != "Jane Doe\nInvestigator. Posted 3 minutes ago at 14:02" {
		t.Fatalf("selected: %q", got)
	}
	got, _ = SelectedText([]byte(page), "p.bio.note, footer")
	if !strings.Contains(got, "Investigator") || !strings.Contains(got, "Copyright") || strings.Contains(got, "Home") {
		t.Fatalf("multi selector: %q", got)
	}
	if _, err := ParseSelector("div > p"); err == nil {
		t.Fatal("combinators should be rejected")
	}
}

func TestNormalizeIgnoresNoise(t *testing.T) {
	a := Normalize("Posted 3 minutes ago at 14:02\nBody", nil)
	b := Normalize("Posted 12 minutes ago at 9:41 PM\nBody", nil)
	if a != b {
		t.Fatalf("noise not removed: %q vs %q", a, b)
	}
	ign, _ := CompileIgnore([]string{`Views: \d+`})
	if Normalize("Views: 10\nX", ign) != Normalize("Views: 99\nX", ign) {
		t.Fatal("ignore pattern not applied")
	}
	if Normalize("Price 10", nil) == Normalize("Price 12", nil) {
		t.Fatal("real changes must survive")
	}
}

func TestLineDiff(t *testing.T) {
	add, rem := LineDiff("a\nb\nc", "a\nc\nd\ne")
	if add != 2 || rem != 1 {
		t.Fatalf("diff: +%d -%d", add, rem)
	}
}

func TestExtract(t *testing.T) {
	ex, emb := Extract([]byte(page), "page.html")
	find := func(name string) string {
		for _, f := range ex.Fields {
			if f.Name == name {
				return f.Value
			}
		}
		return ""
	}
	if find("og:title") != "Jane Doe (@jane)" || find("link:canonical") != "https://example.com/jane" || find("title") != "Profile of Jane" || find("lang") != "en" {
		t.Fatalf("fields: %+v", ex.Fields)
	}
	if len(ex.JSONLD) != 1 {
		t.Fatalf("json-ld: %d", len(ex.JSONLD))
	}
	if len(emb.Scripts) != 3 {
		t.Fatalf("embedded scripts: %+v", emb.Scripts)
	}
	var next struct {
		Props struct {
			User struct{ ID string } `json:"user"`
		} `json:"props"`
	}
	json.Unmarshal(emb.Scripts[1].JSON, &next)
	if emb.Scripts[1].Path != "script#__NEXT_DATA__" || next.Props.User.ID != "123" {
		t.Fatalf("next data: %+v", emb.Scripts[1])
	}
	if !strings.Contains(emb.Scripts[2].Path, "__INITIAL_STATE__") || string(emb.Scripts[2].JSON) != `{"a":1}` {
		t.Fatalf("state assignment: %+v", emb.Scripts[2])
	}
}

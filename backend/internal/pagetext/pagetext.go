// Package pagetext turns captured HTML into comparable text and structured
// data. Nothing here executes or fetches anything: it only parses.
package pagetext

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

var (
	skipTags  = map[string]bool{"script": true, "style": true, "noscript": true, "template": true, "svg": true, "head": true, "iframe": true}
	blockTags = map[string]bool{"p": true, "div": true, "li": true, "tr": true, "br": true, "h1": true, "h2": true, "h3": true, "h4": true,
		"h5": true, "h6": true, "section": true, "article": true, "header": true, "footer": true, "td": true, "th": true,
		"blockquote": true, "pre": true, "main": true, "nav": true, "aside": true, "dd": true, "dt": true, "figcaption": true}
)

// VisibleText extracts the readable text of an HTML document, one block per line.
func VisibleText(src []byte) string {
	doc, err := html.Parse(bytes.NewReader(src))
	if err != nil {
		return ""
	}
	return nodesText([]*html.Node{doc})
}

func nodesText(nodes []*html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && skipTags[n.Data] {
			return
		}
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		if n.Type == html.ElementNode && n.Data == "img" {
			if alt := strings.TrimSpace(attr(n, "alt")); alt != "" {
				b.WriteString(" [image: " + alt + "] ")
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
		if n.Type == html.ElementNode && blockTags[n.Data] {
			b.WriteString("\n")
		}
	}
	for _, n := range nodes {
		walk(n)
		b.WriteString("\n")
	}
	lines := []string{}
	for _, l := range strings.Split(b.String(), "\n") {
		if l = strings.Join(strings.Fields(l), " "); l != "" {
			lines = append(lines, l)
		}
	}
	return strings.Join(lines, "\n")
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}

// ---- selectors ----

// simpleSel matches one element: tag, #id, .class (repeatable) and [attr] or [attr=value].
type simpleSel struct {
	tag, id   string
	classes   []string
	attrKey   string
	attrValue *string
}

var selRe = regexp.MustCompile(`^([a-zA-Z][a-zA-Z0-9-]*)?((?:[#.][A-Za-z0-9_-]+)*)(?:\[([A-Za-z0-9_:-]+)(?:=["']?([^"'\]]*)["']?)?\])?$`)

// ParseSelector accepts a comma-separated list of simple selectors, such as
// "main, #content, article.post, [data-testid=tweetText]".
func ParseSelector(s string) ([]simpleSel, error) {
	out := []simpleSel{}
	for _, part := range strings.Split(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		m := selRe.FindStringSubmatch(part)
		if m == nil {
			return nil, fmt.Errorf("unsupported selector %q: use tag, #id, .class or [attribute=value]", part)
		}
		sel := simpleSel{tag: strings.ToLower(m[1])}
		for _, tok := range regexp.MustCompile(`[#.][A-Za-z0-9_-]+`).FindAllString(m[2], -1) {
			if tok[0] == '#' {
				sel.id = tok[1:]
			} else {
				sel.classes = append(sel.classes, tok[1:])
			}
		}
		if m[3] != "" {
			sel.attrKey = m[3]
			if strings.Contains(part, "=") {
				v := m[4]
				sel.attrValue = &v
			}
		}
		out = append(out, sel)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("empty selector")
	}
	return out, nil
}

func (s simpleSel) match(n *html.Node) bool {
	if n.Type != html.ElementNode || (s.tag != "" && n.Data != s.tag) || (s.id != "" && attr(n, "id") != s.id) {
		return false
	}
	if len(s.classes) > 0 {
		have := map[string]bool{}
		for _, c := range strings.Fields(attr(n, "class")) {
			have[c] = true
		}
		for _, c := range s.classes {
			if !have[c] {
				return false
			}
		}
	}
	if s.attrKey != "" {
		found := false
		for _, a := range n.Attr {
			if a.Key == s.attrKey && (s.attrValue == nil || a.Val == *s.attrValue) {
				found = true
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// SelectedText returns the visible text of the elements matching selector. Nested
// matches are only counted once.
func SelectedText(src []byte, selector string) (string, error) {
	sels, err := ParseSelector(selector)
	if err != nil {
		return "", err
	}
	doc, err := html.Parse(bytes.NewReader(src))
	if err != nil {
		return "", err
	}
	var found []*html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		for _, s := range sels {
			if s.match(n) {
				found = append(found, n)
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	if len(found) == 0 {
		return "", nil
	}
	return nodesText(found), nil
}

// ---- normalisation ----

var builtinNoise = []*regexp.Regexp{
	// relative times: "3 minutes ago", "2h ago", "just now"
	regexp.MustCompile(`(?i)\b\d+\s*(?:s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|wk|weeks?|mo|months?|y|yr|years?)\s+ago\b`),
	regexp.MustCompile(`(?i)\bjust now\b`),
	// clock times such as 14:02 or 2:02:11 PM
	regexp.MustCompile(`(?i)\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b`),
}

// Normalize strips text that changes on every visit, so only meaningful changes
// alter the hash. ignore holds extra regular expressions from the investigator.
func Normalize(text string, ignore []*regexp.Regexp) string {
	out := []string{}
	for _, line := range strings.Split(text, "\n") {
		for _, re := range builtinNoise {
			line = re.ReplaceAllString(line, "")
		}
		for _, re := range ignore {
			line = re.ReplaceAllString(line, "")
		}
		if line = strings.Join(strings.Fields(line), " "); line != "" {
			out = append(out, line)
		}
	}
	return strings.Join(out, "\n")
}

// CompileIgnore compiles investigator-supplied ignore patterns.
func CompileIgnore(patterns []string) ([]*regexp.Regexp, error) {
	out := []*regexp.Regexp{}
	for _, p := range patterns {
		if strings.TrimSpace(p) == "" {
			continue
		}
		re, err := regexp.Compile(p)
		if err != nil {
			return nil, fmt.Errorf("ignore pattern %q: %v", p, err)
		}
		out = append(out, re)
	}
	return out, nil
}

// SHA256 returns the hex SHA-256 of s.
func SHA256(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// LineDiff counts lines added and removed between two texts (as multisets).
func LineDiff(prev, cur string) (added, removed int) {
	count := map[string]int{}
	if prev != "" {
		for _, l := range strings.Split(prev, "\n") {
			count[l]++
		}
	}
	if cur != "" {
		for _, l := range strings.Split(cur, "\n") {
			if count[l] > 0 {
				count[l]--
			} else {
				added++
			}
		}
	}
	for _, n := range count {
		removed += n
	}
	return
}

// ---- structured data ----

// Field is one extracted value and exactly where it came from.
type Field struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Source string `json:"source"` // the artifact it was read from
	Path   string `json:"path"`   // where in that artifact
	Method string `json:"method"` // "stated": read as published
}

// Extracted is written as the capture's extracted.json.
type Extracted struct {
	Format    string            `json:"format"`
	Extractor string            `json:"extractor"`
	Fields    []Field           `json:"fields"`
	JSONLD    []json.RawMessage `json:"json_ld"`
	Embedded  []EmbeddedRef     `json:"embedded"`
}

// EmbeddedRef summarises one embedded data block; its content is in embedded.json.
type EmbeddedRef struct {
	Path  string `json:"path"`
	Type  string `json:"type"`
	Bytes int    `json:"bytes"`
	JSON  bool   `json:"json"`
}

// Embedded is written as the capture's embedded.json: the raw data blocks.
type Embedded struct {
	Format  string          `json:"format"`
	Scripts []EmbeddedBlock `json:"scripts"`
}

type EmbeddedBlock struct {
	Path string          `json:"path"`
	Type string          `json:"type"`
	ID   string          `json:"id,omitempty"`
	JSON json.RawMessage `json:"json,omitempty"`
	Text string          `json:"text,omitempty"`
}

const Extractor = "generic@1"

var stateAssign = regexp.MustCompile(`^\s*(?:window\.|self\.)?(__[A-Z0-9_]+__|[A-Za-z_$][\w$]*(?:State|STATE|Data|DATA))\s*=\s*`)

// Extract reads metadata, JSON-LD and embedded page data from HTML.
func Extract(src []byte, source string) (Extracted, Embedded) {
	ex := Extracted{Format: "lumen-extract/1", Extractor: Extractor, Fields: []Field{}, JSONLD: []json.RawMessage{}, Embedded: []EmbeddedRef{}}
	emb := Embedded{Format: "lumen-embedded/1", Scripts: []EmbeddedBlock{}}
	doc, err := html.Parse(bytes.NewReader(src))
	if err != nil {
		return ex, emb
	}
	add := func(name, value, path string) {
		if value = strings.TrimSpace(value); value != "" {
			ex.Fields = append(ex.Fields, Field{Name: name, Value: value, Source: source, Path: path, Method: "stated"})
		}
	}
	scriptN := 0
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch n.Data {
			case "title":
				if n.FirstChild != nil {
					add("title", n.FirstChild.Data, "title")
				}
			case "meta":
				key := attr(n, "property")
				if key == "" {
					key = attr(n, "name")
				}
				if key == "" {
					key = attr(n, "itemprop")
				}
				if key != "" {
					add(strings.ToLower(key), attr(n, "content"), fmt.Sprintf(`meta[%s="%s"]`, metaAttr(n), key))
				}
			case "link":
				rel := strings.ToLower(attr(n, "rel"))
				if rel == "canonical" || rel == "me" || rel == "author" || strings.Contains(rel, "alternate") && attr(n, "type") != "" {
					add("link:"+rel, attr(n, "href"), fmt.Sprintf(`link[rel="%s"]`, rel))
				}
			case "html":
				add("lang", attr(n, "lang"), "html[lang]")
			case "script":
				typ := strings.ToLower(attr(n, "type"))
				id := attr(n, "id")
				body := ""
				if n.FirstChild != nil {
					body = n.FirstChild.Data
				}
				path := fmt.Sprintf("script[%d]", scriptN)
				if id != "" {
					path = "script#" + id
				}
				scriptN++
				switch {
				case typ == "application/ld+json":
					if json.Valid([]byte(strings.TrimSpace(body))) {
						ex.JSONLD = append(ex.JSONLD, json.RawMessage(strings.TrimSpace(body)))
					}
					emb.Scripts = append(emb.Scripts, block(path, typ, id, body))
				case strings.Contains(typ, "json"):
					emb.Scripts = append(emb.Scripts, block(path, typ, id, body))
				case len(body) > 0 && stateAssign.MatchString(body):
					// window.__INITIAL_STATE__ = {...};
					m := stateAssign.FindStringSubmatch(body)
					rest := strings.TrimRight(strings.TrimSpace(body[len(m[0]):]), ";")
					b := block(path+" "+m[1], "javascript-assignment", id, rest)
					if b.JSON == nil {
						b.Text = body
					}
					emb.Scripts = append(emb.Scripts, b)
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	for _, b := range emb.Scripts {
		size := len(b.JSON) + len(b.Text)
		ex.Embedded = append(ex.Embedded, EmbeddedRef{Path: b.Path, Type: b.Type, Bytes: size, JSON: b.JSON != nil})
	}
	return ex, emb
}

func metaAttr(n *html.Node) string {
	for _, k := range []string{"property", "name", "itemprop"} {
		if attr(n, k) != "" {
			return k
		}
	}
	return "name"
}

func block(path, typ, id, body string) EmbeddedBlock {
	b := EmbeddedBlock{Path: path, Type: typ, ID: id}
	t := strings.TrimSpace(body)
	if json.Valid([]byte(t)) {
		b.JSON = json.RawMessage(t)
	} else {
		b.Text = body
	}
	return b
}

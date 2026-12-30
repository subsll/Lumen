package api

import (
	"net/url"
	"regexp"
	"strings"

	"golang.org/x/net/publicsuffix"
)

// Selector is something a breach source can be searched for.
type Selector struct {
	Type  string `json:"type"` // "email" or "domain"
	Value string `json:"value"`
}

const (
	domainPattern = `(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]`
	emailPattern  = `[a-z0-9._%+&'-]{1,64}@` + domainPattern
	maxSelectors  = 30
)

var (
	domainRe     = regexp.MustCompile(`^` + domainPattern + `$`)
	emailRe      = regexp.MustCompile(`^` + emailPattern + `$`)
	findEmailRe  = regexp.MustCompile(`(?i)` + emailPattern)
	findDomainRe = regexp.MustCompile(`(?i)` + domainPattern)
)

// Mail providers: searching the whole provider says nothing about the exhibit.
var mailProviders = keySet(`gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com
	icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.com gmx.de gmx.net web.de mail.com
	mail.ru yandex.ru yandex.com zoho.com tutanota.com`)

// realDomain reports whether d ends in a suffix that exists on the internet,
// which tells example.com from report.pdf.
func realDomain(d string) bool {
	suffix, icann := publicsuffix.PublicSuffix(d)
	return icann && suffix != d && len(d) <= 253 && domainRe.MatchString(d)
}

// parseSelector reads an email address, domain name or web address.
func parseSelector(s string) (Selector, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if strings.Contains(s, "://") {
		if u, err := url.Parse(s); err == nil {
			s = u.Hostname()
		}
	}
	if _, host, ok := strings.Cut(s, "@"); ok {
		if emailRe.MatchString(s) && realDomain(host) {
			return Selector{"email", s}, nil
		}
	} else if s = strings.TrimSuffix(s, "."); realDomain(s) {
		return Selector{"domain", s}, nil
	}
	return Selector{}, badRequest("enter an email address or a domain name, such as name@example.com or example.com")
}

// findSelectors lists the email addresses and domains in the texts, in order.
// Domains are reduced to the part that was registered: www.example.com gives
// example.com.
func findSelectors(texts ...string) []Selector {
	out := []Selector{}
	seen := map[Selector]bool{}
	add := func(sel Selector) {
		if len(out) < maxSelectors && !seen[sel] {
			seen[sel] = true
			out = append(out, sel)
		}
	}
	addDomain := func(d string) {
		if !realDomain(d) {
			return
		}
		if reg, err := publicsuffix.EffectiveTLDPlusOne(d); err == nil && !mailProviders[reg] {
			add(Selector{"domain", reg})
		}
	}
	for _, t := range texts {
		for _, m := range findEmailRe.FindAllString(t, -1) {
			if sel, err := parseSelector(strings.TrimLeft(m, ".'")); err == nil {
				add(sel)
				addDomain(sel.Value[strings.Index(sel.Value, "@")+1:])
			}
		}
		// Without the addresses, or first.last@… would look like a domain.
		for _, m := range findDomainRe.FindAllString(findEmailRe.ReplaceAllString(t, " "), -1) {
			addDomain(strings.ToLower(m))
		}
	}
	return out
}

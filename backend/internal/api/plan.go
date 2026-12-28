package api

import (
	"net/url"
	"regexp"
	"strings"
)

// planFields are the collection plan fields an investigator fills in for an
// exhibit. The plan's ID, date and tags are the exhibit reference, AcquiredAt
// and Tags of the evidence itself.
type planFields struct {
	Task    string `json:"task"`
	Source  string `json:"source"`
	KeyInfo string `json:"key_info"`
	// Admiralty code: A–F for the source, 1–6 for the information, "" if not rated.
	SourceReliability string `json:"source_reliability"`
	InfoCredibility   string `json:"info_credibility"`
}

var (
	reliabilityRe = regexp.MustCompile(`^[A-F]?$`)
	credibilityRe = regexp.MustCompile(`^[1-6]?$`)
)

// clean trims the fields and checks the rating.
func (p planFields) clean() (planFields, error) {
	p.Task = strings.TrimSpace(p.Task)
	p.Source = strings.TrimSpace(p.Source)
	p.KeyInfo = strings.TrimSpace(p.KeyInfo)
	p.SourceReliability = strings.ToUpper(strings.TrimSpace(p.SourceReliability))
	p.InfoCredibility = strings.TrimSpace(p.InfoCredibility)
	if !reliabilityRe.MatchString(p.SourceReliability) {
		return p, badRequest("source_reliability must be a letter from A to F, or empty")
	}
	if !credibilityRe.MatchString(p.InfoCredibility) {
		return p, badRequest("info_credibility must be a number from 1 to 6, or empty")
	}
	return p, nil
}

// addTo adds the fields that were filled in to a custody event's details.
func (p planFields) addTo(details map[string]any) {
	for k, v := range map[string]string{
		"task": p.Task, "source": p.Source, "key_info": p.KeyInfo,
		"source_reliability": p.SourceReliability, "info_credibility": p.InfoCredibility,
	} {
		if v != "" {
			details[k] = v
		}
	}
}

// ratingCode formats an Admiralty rating, e.g. "B2". A half that has not been
// rated shows as "–"; an exhibit without any rating gives "".
func ratingCode(reliability, credibility string) string {
	if reliability == "" && credibility == "" {
		return ""
	}
	if reliability == "" {
		reliability = "–"
	}
	if credibility == "" {
		credibility = "–"
	}
	return reliability + credibility
}

var reliabilityLabels = map[string]string{
	"A": "completely reliable", "B": "usually reliable", "C": "fairly reliable",
	"D": "not usually reliable", "E": "unreliable", "F": "reliability cannot be judged",
}

var credibilityLabels = map[string]string{
	"1": "confirmed by other sources", "2": "probably true", "3": "possibly true",
	"4": "doubtful", "5": "improbable", "6": "truth cannot be judged",
}

// ratingText spells a rating out for the printed report.
func ratingText(reliability, credibility string) string {
	parts := []string{}
	if l := reliabilityLabels[reliability]; l != "" {
		parts = append(parts, "source: "+l)
	}
	if l := credibilityLabels[credibility]; l != "" {
		parts = append(parts, "information: "+l)
	}
	return strings.Join(parts, "; ")
}

func isWebURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && !strings.ContainsAny(s, " \t\r\n")
}

// cleanURL accepts an http(s) address or nothing.
func cleanURL(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s != "" && !isWebURL(s) {
		return "", badRequest("url must be a full address starting with http:// or https://")
	}
	return s, nil
}

// sourceFor names the source of a page when the investigator did not: its site.
func sourceFor(source, address string) string {
	if source != "" {
		return source
	}
	u, err := url.Parse(address)
	if err != nil || u.Hostname() == "" {
		return address
	}
	return strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
}

package api

import (
	"context"
	"encoding/json"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// maxGraphBreaches keeps a check of a large domain, which can match hundreds of
// sources, from burying the rest of the graph.
const maxGraphBreaches = 60

// GraphBreach is what a breach node stands for: a leaked source, and the checks
// in this case that matched it.
type GraphBreach struct {
	Exposed []string           `json:"exposed"`
	Checks  []GraphBreachCheck `json:"checks"`
}

type GraphBreachCheck struct {
	CheckID    string    `json:"check_id"`
	EvidenceID string    `json:"evidence_id"`
	ExhibitRef string    `json:"exhibit_ref"`
	Selector   string    `json:"selector"`
	Records    int       `json:"records"`
	HasRecords bool      `json:"has_records"` // the records themselves were kept
	CheckedAt  time.Time `json:"checked_at"`
	// graphEvidence is the exhibit on the canvas: the first capture of a series.
	graphEvidence string
}

type breachCheckRow struct {
	GraphBreachCheck
	sources []BreachSource
}

// groupBreaches turns checks into breaches by source name.
func groupBreaches(checks []breachCheckRow) map[string]*GraphBreach {
	out := map[string]*GraphBreach{}
	for _, c := range checks {
		for _, src := range c.sources {
			b := out[src.Name]
			if b == nil {
				b = &GraphBreach{Exposed: []string{}}
				out[src.Name] = b
			}
			for _, f := range src.Exposed {
				i := sort.SearchStrings(b.Exposed, f)
				if i == len(b.Exposed) || b.Exposed[i] != f {
					b.Exposed = append(b.Exposed, f)
					sort.Strings(b.Exposed)
				}
			}
			match := c.GraphBreachCheck
			match.Records = src.Records
			b.Checks = append(b.Checks, match)
		}
	}
	return out
}

func (b *GraphBreach) records() int {
	n := 0
	for _, c := range b.Checks {
		n += c.Records
	}
	return n
}

// loadGraphBreaches reads the latest check of each address or domain per exhibit.
func loadGraphBreaches(ctx context.Context, tx pgx.Tx, caseID, caseRef string) (map[string]*GraphBreach, error) {
	rows, err := tx.Query(ctx, `SELECT DISTINCT ON (e.number, b.selector) b.id, e.id, e.number, COALESCE(e.snapshot_of, e.id),
			b.selector, b.records_sha256 <> '', b.created_at, b.sources
		FROM breach_checks b JOIN evidence e ON e.id = b.evidence_id
		WHERE e.case_id=$1 ORDER BY e.number, b.selector, b.created_at DESC`, caseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var checks []breachCheckRow
	for rows.Next() {
		var c breachCheckRow
		var number int
		var sources []byte
		if err := rows.Scan(&c.CheckID, &c.EvidenceID, &number, &c.graphEvidence, &c.Selector, &c.HasRecords, &c.CheckedAt, &sources); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(sources, &c.sources); err != nil {
			return nil, err
		}
		c.ExhibitRef = exhibitRef(caseRef, number)
		checks = append(checks, c)
	}
	return groupBreaches(checks), rows.Err()
}

// addBreachNodes gives breaches that are not on the canvas yet a node, largest
// first, and returns how many were left out.
func addBreachNodes(ctx context.Context, tx pgx.Tx, caseID string, breaches map[string]*GraphBreach) (int, error) {
	rows, err := tx.Query(ctx, `SELECT label FROM graph_nodes WHERE case_id=$1 AND kind='breach'`, caseID)
	if err != nil {
		return 0, err
	}
	placed, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	have := map[string]bool{}
	for _, name := range placed {
		have[name] = true
	}
	var missing []string
	for name := range breaches {
		if !have[name] {
			missing = append(missing, name)
		}
	}
	sort.Slice(missing, func(i, j int) bool {
		a, b := breaches[missing[i]].records(), breaches[missing[j]].records()
		if a != b {
			return a > b
		}
		return missing[i] < missing[j]
	})
	omitted := 0
	if room := max(0, maxGraphBreaches-len(placed)); len(missing) > room {
		omitted = len(missing) - room
		missing = missing[:room]
	}
	return omitted, placeNodes(ctx, tx, caseID, len(missing), func(i int, x, y float64) error {
		_, err := tx.Exec(ctx, `INSERT INTO graph_nodes (id, case_id, kind, label, x, y)
			VALUES ($1,$2,'breach',$3,$4,$5) ON CONFLICT DO NOTHING`, uuid.NewString(), caseID, missing[i], x, y)
		return err
	})
}

// placeNodes calls add with a spot for each of n new nodes, in rows below
// whatever is already on the canvas.
func placeNodes(ctx context.Context, tx pgx.Tx, caseID string, n int, add func(i int, x, y float64) error) error {
	if n == 0 {
		return nil
	}
	var maxY *float64
	if err := tx.QueryRow(ctx, `SELECT max(y) FROM graph_nodes WHERE case_id=$1 AND NOT hidden`, caseID).Scan(&maxY); err != nil {
		return err
	}
	top := 0.0
	if maxY != nil {
		top = *maxY + 180
	}
	for i := range n {
		if err := add(i, float64(i%4)*300, top+float64(i/4)*150); err != nil {
			return err
		}
	}
	return nil
}

// breachLinks draws a line from each exhibit to the breaches found through it,
// labelled with the addresses or domains that matched. The investigator's own
// link between the same two nodes takes its place.
func breachLinks(nodes []GraphNode, links []GraphLink) []GraphLink {
	evidence := map[string]string{} // evidence ID to node ID
	for _, n := range nodes {
		if n.EvidenceID != nil {
			evidence[*n.EvidenceID] = n.ID
		}
	}
	linked := map[[2]string]bool{}
	for _, l := range links {
		linked[[2]string{l.SourceID, l.TargetID}] = true
		linked[[2]string{l.TargetID, l.SourceID}] = true
	}
	var out []GraphLink
	for _, n := range nodes {
		if n.Breach == nil {
			continue
		}
		selectors := map[string][]string{}
		var order []string
		for _, c := range n.Breach.Checks {
			from := evidence[c.graphEvidence]
			if from == "" || linked[[2]string{from, n.ID}] {
				continue
			}
			if selectors[from] == nil {
				order = append(order, from)
			}
			if !slices.Contains(selectors[from], c.Selector) {
				selectors[from] = append(selectors[from], c.Selector)
			}
		}
		for _, from := range order {
			out = append(out, GraphLink{ID: "breach-" + from + "-" + n.ID, SourceID: from, TargetID: n.ID,
				Label: strings.Join(selectors[from], ", "), Derived: true})
		}
	}
	return out
}

package api

import (
	"context"
	"math"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Entity kinds an investigator can place on a case graph next to its evidence.
var entityKinds = map[string]bool{
	"person": true, "account": true, "organization": true, "domain": true,
	"email": true, "phone": true, "location": true, "other": true,
}

const (
	maxLabel = 200
	maxNotes = 4000
)

type GraphNode struct {
	ID         string  `json:"id"`
	EvidenceID *string `json:"evidence_id"`
	// "evidence", "breach", a built-in entity kind, or the ID of a custom type.
	Kind   string  `json:"kind"`
	Label  string  `json:"label"`
	Notes  string  `json:"notes"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Hidden bool    `json:"hidden"`
	// Evidence nodes only: what the exhibit is.
	ExhibitRef      string `json:"exhibit_ref,omitempty"`
	EvidenceKind    string `json:"evidence_kind,omitempty"`
	Source          string `json:"source,omitempty"`
	IntegrityStatus string `json:"integrity_status,omitempty"`
	// Breach nodes only.
	Breach *GraphBreach `json:"breach,omitempty"`
}

type GraphLink struct {
	ID       string `json:"id"`
	SourceID string `json:"source_id"`
	TargetID string `json:"target_id"`
	Label    string `json:"label"`
	// Derived links follow from breach checks: they are not stored or editable.
	Derived bool `json:"derived,omitempty" db:"-"`
}

type Graph struct {
	Nodes []GraphNode `json:"nodes"`
	Links []GraphLink `json:"links"`
	Types []GraphType `json:"types"`
	// BreachesOmitted is how many smaller breaches did not get a node.
	BreachesOmitted int `json:"breaches_omitted"`
}

// graphWritable refuses changes to the graph of an archived case.
func graphWritable(ctx context.Context, tx pgx.Tx, caseID string) error {
	var status string
	if err := tx.QueryRow(ctx, `SELECT status FROM cases WHERE id=$1 FOR SHARE`, caseID).Scan(&status); err != nil {
		return err
	}
	if status == "archived" {
		return badRequest("this case is archived: its graph is read-only")
	}
	return nil
}

func cleanText(s string, max int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > max {
		s = string(r[:max])
	}
	return s
}

func finite(f float64) bool { return !math.IsNaN(f) && !math.IsInf(f, 0) }

// getGraph returns a case's graph. Evidence that has no node yet gets one,
// placed in rows below whatever is already on the canvas.
func (s *Server) getGraph(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	var g Graph
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		var caseRef string
		if err := tx.QueryRow(ctx, `SELECT reference FROM cases WHERE id=$1`, id).Scan(&caseRef); err != nil {
			return err
		}
		// Only the first capture of a re-captured page goes on the canvas.
		rows, err := tx.Query(ctx, `SELECT e.id FROM evidence e
			WHERE e.case_id=$1 AND e.snapshot_of IS NULL
			  AND NOT EXISTS (SELECT 1 FROM graph_nodes n WHERE n.evidence_id = e.id)
			ORDER BY e.number`, id)
		if err != nil {
			return err
		}
		missing, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		if err := placeNodes(ctx, tx, id, len(missing), func(i int, x, y float64) error {
			_, err := tx.Exec(ctx, `INSERT INTO graph_nodes (id, case_id, evidence_id, kind, x, y)
				VALUES ($1,$2,$3,'evidence',$4,$5) ON CONFLICT (evidence_id) DO NOTHING`,
				uuid.NewString(), id, missing[i], x, y)
			return err
		}); err != nil {
			return err
		}
		breaches, err := loadGraphBreaches(ctx, tx, id, caseRef)
		if err != nil {
			return err
		}
		if g.BreachesOmitted, err = addBreachNodes(ctx, tx, id, breaches); err != nil {
			return err
		}

		rows, err = tx.Query(ctx, `SELECT n.id, n.evidence_id, COALESCE(n.type_id::text, n.kind), COALESCE(e.title, n.label), n.notes, n.x, n.y, n.hidden,
				COALESCE(e.number, 0), COALESCE(e.kind, ''), COALESCE(NULLIF(e.url, ''), e.source, ''), COALESCE(e.integrity_status, '')
			FROM graph_nodes n LEFT JOIN evidence e ON e.id = n.evidence_id
			WHERE n.case_id=$1 ORDER BY n.created_at, e.number NULLS LAST, n.id`, id)
		if err != nil {
			return err
		}
		g.Nodes = []GraphNode{}
		for rows.Next() {
			var n GraphNode
			var number int
			if err := rows.Scan(&n.ID, &n.EvidenceID, &n.Kind, &n.Label, &n.Notes, &n.X, &n.Y, &n.Hidden,
				&number, &n.EvidenceKind, &n.Source, &n.IntegrityStatus); err != nil {
				rows.Close()
				return err
			}
			if n.EvidenceID != nil {
				n.ExhibitRef = exhibitRef(caseRef, number)
			}
			if n.Kind == "breach" {
				n.Breach = breaches[n.Label]
			}
			g.Nodes = append(g.Nodes, n)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `SELECT id, source_id, target_id, label FROM graph_links WHERE case_id=$1 ORDER BY created_at, id`, id)
		if err != nil {
			return err
		}
		if g.Links, err = pgx.CollectRows(rows, pgx.RowToStructByPos[GraphLink]); err != nil {
			return err
		}
		g.Links = append(g.Links, breachLinks(g.Nodes, g.Links)...)
		g.Types, err = listGraphTypes(ctx, tx)
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, g)
}

// putGraphLayout stores node positions. Layout is presentation only, so it is
// not written to the chain of custody.
func (s *Server) putGraphLayout(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in []struct {
		ID string  `json:"id"`
		X  float64 `json:"x"`
		Y  float64 `json:"y"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	if len(in) > 5000 {
		writeErr(w, badRequest("too many nodes in one layout update"))
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := graphWritable(ctx, tx, id); err != nil {
			return err
		}
		for _, p := range in {
			if _, err := uuid.Parse(p.ID); err != nil || !finite(p.X) || !finite(p.Y) {
				return badRequest("invalid node position")
			}
			if _, err := tx.Exec(ctx, `UPDATE graph_nodes SET x=$1, y=$2 WHERE id=$3 AND case_id=$4`, p.X, p.Y, p.ID, id); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) addGraphNode(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Kind  string  `json:"kind"`
		Label string  `json:"label"`
		Notes string  `json:"notes"`
		X     float64 `json:"x"`
		Y     float64 `json:"y"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	n := GraphNode{ID: uuid.NewString(), Kind: in.Kind, Label: cleanText(in.Label, maxLabel), Notes: cleanText(in.Notes, maxNotes), X: in.X, Y: in.Y}
	switch {
	case n.Label == "":
		writeErr(w, badRequest("an entity needs a name"))
		return
	case !finite(n.X) || !finite(n.Y):
		writeErr(w, badRequest("invalid position"))
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := graphWritable(ctx, tx, id); err != nil {
			return err
		}
		k, err := resolveKind(ctx, tx, in.Kind)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO graph_nodes (id, case_id, kind, type_id, label, notes, x, y) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
			n.ID, id, k.Kind, k.TypeID, n.Label, n.Notes, n.X, n.Y); err != nil {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: id, Action: "graph.entity_added", Details: map[string]string{
			"node_id": n.ID, "kind": k.Name, "label": n.Label, "notes": n.Notes,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, n)
}

type nodeRow struct {
	CaseID     string
	EvidenceID *string
	Kind       nodeKind
	Label      string
	Notes      string
	Hidden     bool
}

func loadNode(ctx context.Context, tx pgx.Tx, id string) (nodeRow, error) {
	var n nodeRow
	err := tx.QueryRow(ctx, `SELECT n.case_id, n.evidence_id, n.kind, n.type_id, COALESCE(t.name, n.kind), COALESCE(e.title, n.label), n.notes, n.hidden
		FROM graph_nodes n LEFT JOIN evidence e ON e.id = n.evidence_id LEFT JOIN graph_types t ON t.id = n.type_id WHERE n.id=$1 FOR UPDATE OF n`, id).
		Scan(&n.CaseID, &n.EvidenceID, &n.Kind.Kind, &n.Kind.TypeID, &n.Kind.Name, &n.Label, &n.Notes, &n.Hidden)
	return n, err
}

// updateGraphNode renames or re-describes an entity, or puts hidden evidence
// back on the canvas.
func (s *Server) updateGraphNode(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Kind   *string  `json:"kind"`
		Label  *string  `json:"label"`
		Notes  *string  `json:"notes"`
		Hidden *bool    `json:"hidden"`
		X      *float64 `json:"x"`
		Y      *float64 `json:"y"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		n, err := loadNode(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := graphWritable(ctx, tx, n.CaseID); err != nil {
			return err
		}
		if in.Hidden != nil {
			if n.EvidenceID == nil && n.Kind.Kind != "breach" {
				return badRequest("only evidence and breaches can be hidden; remove an entity instead")
			}
			if *in.Hidden {
				return badRequest("use DELETE to take it off the graph")
			}
			if _, err := tx.Exec(ctx, `UPDATE graph_nodes SET hidden=false WHERE id=$1`, id); err != nil {
				return err
			}
		}
		if in.X != nil && in.Y != nil && finite(*in.X) && finite(*in.Y) {
			if _, err := tx.Exec(ctx, `UPDATE graph_nodes SET x=$1, y=$2 WHERE id=$3`, *in.X, *in.Y, id); err != nil {
				return err
			}
		}
		if in.Kind == nil && in.Label == nil && in.Notes == nil {
			return nil
		}
		if n.EvidenceID != nil {
			return badRequest("an evidence node takes its name from the exhibit")
		}
		if n.Kind.Kind == "breach" {
			return badRequest("a breach node takes its name from the breach check")
		}
		changed := map[string]map[string]string{}
		if in.Kind != nil {
			k, err := resolveKind(ctx, tx, *in.Kind)
			if err != nil {
				return err
			}
			// Names are unique across built-in and custom types.
			if k.Name != n.Kind.Name {
				changed["kind"] = map[string]string{"from": n.Kind.Name, "to": k.Name}
				n.Kind = k
			}
		}
		if in.Label != nil {
			label := cleanText(*in.Label, maxLabel)
			if label == "" {
				return badRequest("an entity needs a name")
			}
			if label != n.Label {
				changed["label"] = map[string]string{"from": n.Label, "to": label}
				n.Label = label
			}
		}
		if in.Notes != nil {
			if notes := cleanText(*in.Notes, maxNotes); notes != n.Notes {
				changed["notes"] = map[string]string{"from": n.Notes, "to": notes}
				n.Notes = notes
			}
		}
		if len(changed) == 0 {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE graph_nodes SET kind=$1, type_id=$2, label=$3, notes=$4 WHERE id=$5`, n.Kind.Kind, n.Kind.TypeID, n.Label, n.Notes, id); err != nil {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: n.CaseID, Action: "graph.entity_updated", Details: map[string]any{
			"node_id": id, "label": n.Label, "changes": changed,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// deleteGraphNode removes an entity, or takes evidence or a breach off the canvas. Either
// way the node's links go with it, and each removal is recorded.
func (s *Server) deleteGraphNode(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		n, err := loadNode(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := graphWritable(ctx, tx, n.CaseID); err != nil {
			return err
		}
		if err := s.removeLinks(ctx, tx, n.CaseID, `source_id=$1 OR target_id=$1`, id); err != nil {
			return err
		}
		if n.EvidenceID != nil || n.Kind.Kind == "breach" {
			_, err := tx.Exec(ctx, `UPDATE graph_nodes SET hidden=true WHERE id=$1`, id)
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM graph_nodes WHERE id=$1`, id); err != nil {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: n.CaseID, Action: "graph.entity_removed", Details: map[string]string{
			"node_id": id, "kind": n.Kind.Name, "label": n.Label,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type linkEnd struct {
	ID, CaseID, Name string
	Hidden           bool
}

// loadLinkEnd loads a node with the name the custody record uses for it: the
// exhibit reference and title for evidence, the entity's name otherwise.
func loadLinkEnd(ctx context.Context, tx pgx.Tx, id string) (linkEnd, error) {
	var e linkEnd
	var ref, title *string
	var number *int
	err := tx.QueryRow(ctx, `SELECT n.id, n.case_id, n.hidden, n.label, c.reference, e.number, e.title
		FROM graph_nodes n LEFT JOIN evidence e ON e.id = n.evidence_id LEFT JOIN cases c ON c.id = e.case_id
		WHERE n.id=$1`, id).Scan(&e.ID, &e.CaseID, &e.Hidden, &e.Name, &ref, &number, &title)
	if err == nil && ref != nil && number != nil && title != nil {
		e.Name = exhibitRef(*ref, *number) + " " + *title
	}
	return e, err
}

// removeLinks deletes the links matching where (with $1 bound to arg) and
// records one custody event per link.
func (s *Server) removeLinks(ctx context.Context, tx pgx.Tx, caseID, where, arg string) error {
	rows, err := tx.Query(ctx, `DELETE FROM graph_links WHERE `+where+` RETURNING id, source_id, target_id, label`, arg)
	if err != nil {
		return err
	}
	links, err := pgx.CollectRows(rows, pgx.RowToStructByPos[GraphLink])
	if err != nil {
		return err
	}
	for _, l := range links {
		src, err := loadLinkEnd(ctx, tx, l.SourceID)
		if err != nil {
			return err
		}
		dst, err := loadLinkEnd(ctx, tx, l.TargetID)
		if err != nil {
			return err
		}
		if _, err := s.record(ctx, tx, eventInput{CaseID: caseID, Action: "graph.link_removed", Details: map[string]string{
			"link_id": l.ID, "from": src.Name, "to": dst.Name, "label": l.Label,
		}}); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) addGraphLink(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		SourceID string `json:"source_id"`
		TargetID string `json:"target_id"`
		Label    string `json:"label"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	_, e1 := uuid.Parse(in.SourceID)
	_, e2 := uuid.Parse(in.TargetID)
	if e1 != nil || e2 != nil || in.SourceID == in.TargetID {
		writeErr(w, badRequest("a link joins two different nodes"))
		return
	}
	l := GraphLink{ID: uuid.NewString(), SourceID: in.SourceID, TargetID: in.TargetID, Label: cleanText(in.Label, maxLabel)}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := graphWritable(ctx, tx, id); err != nil {
			return err
		}
		src, err := loadLinkEnd(ctx, tx, l.SourceID)
		if err != nil {
			return badRequest("unknown source node")
		}
		dst, err := loadLinkEnd(ctx, tx, l.TargetID)
		if err != nil {
			return badRequest("unknown target node")
		}
		if src.CaseID != id || dst.CaseID != id || src.Hidden || dst.Hidden {
			return badRequest("both nodes must be on this case's graph")
		}
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM graph_links
			WHERE (source_id=$1 AND target_id=$2) OR (source_id=$2 AND target_id=$1))`, l.SourceID, l.TargetID).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return badRequest("these nodes are already linked")
		}
		if _, err := tx.Exec(ctx, `INSERT INTO graph_links (id, case_id, source_id, target_id, label) VALUES ($1,$2,$3,$4,$5)`,
			l.ID, id, l.SourceID, l.TargetID, l.Label); err != nil {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: id, Action: "graph.link_added", Details: map[string]string{
			"link_id": l.ID, "from": src.Name, "to": dst.Name, "label": l.Label,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, l)
}

func (s *Server) updateGraphLink(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	var in struct {
		Label string `json:"label"`
	}
	if err := decode(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	label := cleanText(in.Label, maxLabel)
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		var l GraphLink
		var caseID string
		if err := tx.QueryRow(ctx, `SELECT id, source_id, target_id, label, case_id FROM graph_links WHERE id=$1 FOR UPDATE`, id).
			Scan(&l.ID, &l.SourceID, &l.TargetID, &l.Label, &caseID); err != nil {
			return err
		}
		if err := graphWritable(ctx, tx, caseID); err != nil {
			return err
		}
		if label == l.Label {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE graph_links SET label=$1 WHERE id=$2`, label, id); err != nil {
			return err
		}
		src, err := loadLinkEnd(ctx, tx, l.SourceID)
		if err != nil {
			return err
		}
		dst, err := loadLinkEnd(ctx, tx, l.TargetID)
		if err != nil {
			return err
		}
		_, err = s.record(ctx, tx, eventInput{CaseID: caseID, Action: "graph.link_updated", Details: map[string]string{
			"link_id": id, "from": src.Name, "to": dst.Name, "label_from": l.Label, "label": label,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deleteGraphLink(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		var caseID string
		if err := tx.QueryRow(ctx, `SELECT case_id FROM graph_links WHERE id=$1`, id).Scan(&caseID); err != nil {
			return err
		}
		if err := graphWritable(ctx, tx, caseID); err != nil {
			return err
		}
		return s.removeLinks(ctx, tx, caseID, `id=$1`, id)
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

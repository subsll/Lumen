package api

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const maxTypeName = 40

// Icons and colours a node type can use. The web app maps each key to a
// drawing (web/src/lib/graph-types.ts).
var (
	typeIcons = keySet(`tag car plane ship wallet credit-card banknote briefcase users smartphone
		server network hash key file image calendar house flag bug`)
	typeColors = keySet(`neutral red orange green teal blue violet pink`)
	// Names of the built-in kinds, which a custom type may not reuse.
	reservedTypeNames = map[string]bool{
		"evidence": true, "breach": true, "person": true, "account": true, "organization": true, "organisation": true,
		"domain": true, "email": true, "email address": true, "phone": true, "phone number": true,
		"location": true, "other": true, "custom": true,
	}
)

func keySet(s string) map[string]bool {
	m := map[string]bool{}
	for _, k := range strings.Fields(s) {
		m[k] = true
	}
	return m
}

// GraphType is a node type the investigator defined. A node of this type has
// the type's ID as its kind in the API.
type GraphType struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Icon  string `json:"icon"`
	Color string `json:"color"`
}

// clean normalises a new type and reports what is wrong with it.
func (t *GraphType) clean() error {
	t.Name = strings.Join(strings.Fields(t.Name), " ")
	switch {
	case t.Name == "":
		return badRequest("a type needs a name")
	case len([]rune(t.Name)) > maxTypeName:
		return badRequest("a type name can have at most %d characters", maxTypeName)
	case reservedTypeNames[strings.ToLower(t.Name)]:
		return badRequest("%q is already a built-in type", t.Name)
	case !typeIcons[t.Icon]:
		return badRequest("unknown icon %q", t.Icon)
	case !typeColors[t.Color]:
		return badRequest("unknown colour %q", t.Color)
	}
	return nil
}

func listGraphTypes(ctx context.Context, tx pgx.Tx) ([]GraphType, error) {
	rows, err := tx.Query(ctx, `SELECT id, name, icon, color FROM graph_types ORDER BY lower(name)`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[GraphType])
}

// nodeKind is an entity's kind: built in, or one the investigator defined.
type nodeKind struct {
	Kind   string  // as stored: a built-in kind or "custom"
	TypeID *string // set for a custom type
	Name   string  // as written to the custody record
}

// resolveKind turns the kind a client sent, a built-in kind or the ID of a
// custom type, into what is stored and recorded.
func resolveKind(ctx context.Context, tx pgx.Tx, kind string) (nodeKind, error) {
	if entityKinds[kind] {
		return nodeKind{Kind: kind, Name: kind}, nil
	}
	unknown := badRequest("unknown entity kind %q", kind)
	id, err := uuid.Parse(kind)
	if err != nil {
		return nodeKind{}, unknown
	}
	typeID := id.String()
	k := nodeKind{Kind: "custom", TypeID: &typeID}
	err = tx.QueryRow(ctx, `SELECT name FROM graph_types WHERE id=$1 FOR KEY SHARE`, typeID).Scan(&k.Name)
	if errors.Is(err, pgx.ErrNoRows) {
		return nodeKind{}, unknown
	}
	return k, err
}

func (s *Server) addGraphType(w http.ResponseWriter, r *http.Request) {
	var t GraphType
	if err := decode(r, &t); err != nil {
		writeErr(w, err)
		return
	}
	if err := t.clean(); err != nil {
		writeErr(w, err)
		return
	}
	t.ID = uuid.NewString()
	ctx := r.Context()
	err := s.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO graph_types (id, name, icon, color) VALUES ($1,$2,$3,$4)`,
			t.ID, t.Name, t.Icon, t.Color); err != nil {
			var pe *pgconn.PgError
			if errors.As(err, &pe) && pe.Code == "23505" {
				return badRequest("there is already a type called %q", t.Name)
			}
			return err
		}
		_, err := s.record(ctx, tx, eventInput{Action: "graph.type_added", Details: map[string]string{
			"type_id": t.ID, "name": t.Name, "icon": t.Icon, "color": t.Color,
		}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 201, t)
}

// deleteGraphType removes a type that no node uses, in any case.
func (s *Server) deleteGraphType(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r)
	if err != nil {
		writeErr(w, err)
		return
	}
	ctx := r.Context()
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		var name string
		if err := tx.QueryRow(ctx, `SELECT name FROM graph_types WHERE id=$1 FOR UPDATE`, id).Scan(&name); err != nil {
			return err
		}
		var used int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM graph_nodes WHERE type_id=$1`, id).Scan(&used); err != nil {
			return err
		}
		if used > 0 {
			return badRequest("%q is still used on a case graph (nodes: %d); change or delete those first", name, used)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM graph_types WHERE id=$1`, id); err != nil {
			return err
		}
		_, err := s.record(ctx, tx, eventInput{Action: "graph.type_removed", Details: map[string]string{"type_id": id, "name": name}})
		return err
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

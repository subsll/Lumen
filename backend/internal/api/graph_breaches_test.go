package api

import (
	"reflect"
	"testing"
)

func TestGraphBreaches(t *testing.T) {
	check := func(id, evidence, selector string, sources ...BreachSource) breachCheckRow {
		return breachCheckRow{GraphBreachCheck{CheckID: id, EvidenceID: evidence, Selector: selector, graphEvidence: evidence}, sources}
	}
	breaches := groupBreaches([]breachCheckRow{
		check("c1", "ev1", "example.com", BreachSource{"LeakOne", 5, []string{"email", "phone"}}, BreachSource{"Shop", 1, []string{"name"}}),
		check("c2", "ev1", "a@example.com", BreachSource{"LeakOne", 1, []string{"email", "password"}}),
		check("c3", "ev2", "a@example.com", BreachSource{"LeakOne", 1, []string{"email"}}),
	})
	leak := breaches["LeakOne"]
	if len(breaches) != 2 || len(leak.Checks) != 3 || leak.records() != 7 || !reflect.DeepEqual(leak.Exposed, []string{"email", "password", "phone"}) {
		t.Fatalf("got %+v", leak)
	}

	ev1, ev2 := "ev1", "ev2"
	nodes := []GraphNode{{ID: "n1", EvidenceID: &ev1}, {ID: "n2", EvidenceID: &ev2}, {ID: "b1", Kind: "breach", Breach: leak}}
	got := breachLinks(nodes, []GraphLink{{ID: "own", SourceID: "b1", TargetID: "n2"}})
	want := []GraphLink{{ID: "breach-n1-b1", SourceID: "n1", TargetID: "b1", Label: "example.com, a@example.com", Derived: true}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

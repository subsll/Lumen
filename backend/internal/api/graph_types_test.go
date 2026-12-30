package api

import (
	"strings"
	"testing"
)

func TestGraphTypeClean(t *testing.T) {
	ok := GraphType{Name: "  Crypto   wallet ", Icon: "wallet", Color: "green"}
	if err := ok.clean(); err != nil || ok.Name != "Crypto wallet" {
		t.Fatalf("got %q, %v", ok.Name, err)
	}
	for name, bad := range map[string]GraphType{
		"empty name":    {Name: "  ", Icon: "tag", Color: "blue"},
		"long name":     {Name: strings.Repeat("é", maxTypeName+1), Icon: "tag", Color: "blue"},
		"built-in name": {Name: "PERSON", Icon: "tag", Color: "blue"},
		"unknown icon":  {Name: "Vehicle", Icon: "nope", Color: "blue"},
		"unknown color": {Name: "Vehicle", Icon: "car", Color: "#fff"},
	} {
		if err := bad.clean(); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

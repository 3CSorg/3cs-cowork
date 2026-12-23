package main

import (
	"os"
	"testing"
)

// The web app checks itself against the same file, in test/stacks.test.ts.
func TestSettleAsTheWebApp(t *testing.T) {
	file, err := os.ReadFile("../test/stacks.json")
	if err != nil {
		t.Fatal(err)
	}
	for i, one := range fromJSON[[]struct {
		Before        *Design
		Design, After Design
	}](string(file)) {
		one.Design.settle(one.Before)
		if got, want := toJSON(one.Design), toJSON(one.After); got != want {
			t.Errorf("case %d:\n got %s\nwant %s", i, got, want)
		}
	}
}

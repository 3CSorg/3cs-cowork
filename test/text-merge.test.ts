import { it } from "node:test";
import assert from "node:assert/strict";
import { diff, mergeText } from "../web/text-merge.ts";

it("finds the changes between two lists", () => {
	let seed = 7;
	const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	for (let round = 0; round < 500; round++) {
		const a = Array.from({ length: random(12) }, () => random(4));
		const b = Array.from({ length: random(12) }, () => random(4));
		const result = [...a];
		for (const { from, length, at, added } of diff(a, b).reverse())
			result.splice(from, length, ...b.slice(at, at + added));
		assert.deepEqual(result, b, `${a} to ${b}`);
	}
});

it("keeps what two people wrote at the same time", () => {
	const base = "# Plan\n\nWe start on Monday.\n\nThen we test.\n";
	const merge = (mine: string, theirs: string) => mergeText(base, mine, theirs);
	const change = (from: string, to: string) => base.replace(from, to);
	assert.equal(
		merge(change("Monday", "Tuesday"), change("test", "ship")),
		"# Plan\n\nWe start on Tuesday.\n\nThen we ship.\n",
	);
	// In the same sentence.
	assert.equal(
		merge(change("We", "They"), change("Monday", "Friday")),
		change("We", "They").replace("Monday", "Friday"),
	);
	// Both at the end.
	assert.equal(merge(base + "\nMine.\n", base + "\nTheirs.\n"), base + "\nTheirs.\n\nMine.\n");
	// The same words: mine.
	assert.equal(merge(change("Monday", "Tuesday"), change("Monday", "Friday")), change("Monday", "Tuesday"));
	assert.equal(merge(base, change("test", "ship")), change("test", "ship"));
	assert.equal(merge(change("test", "ship"), change("test", "ship")), change("test", "ship"));
});

it("never loses a change made somewhere else", () => {
	let seed = 11;
	const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	for (let round = 0; round < 300; round++) {
		const base = Array.from({ length: 12 }, (_, i) => `line ${i} has words\n`);
		const [i, j] = [random(6), 7 + random(5)];
		const edited = (at: number, name: string) =>
			base
				.flatMap((line, n) => (n !== at ? line : random(3) ? line.replace("has", name) : [line, name + "\n"]))
				.join("");
		const result = mergeText(base.join(""), edited(i, "MINE"), edited(j, "THEIRS"));
		assert.match(result, /MINE/);
		assert.match(result, /THEIRS/);
		assert.ok(result.length > base.join("").length - 8);
	}
});

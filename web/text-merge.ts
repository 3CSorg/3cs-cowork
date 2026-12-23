/** Puts together what two people wrote at the same time. No page here, so tests can use it. */

/** `length` items from `from` in the old list become those from `at` in the new one. */
export interface Hunk {
	from: number;
	length: number;
	at: number;
	added: number;
}

const FAR = 2000;

/** What changed between two lists, as few items as possible. Lists too different count as replaced whole. */
export function diff<T>(a: readonly T[], b: readonly T[], same = (x: T, y: T) => x === y): Hunk[] {
	let start = 0;
	while (start < a.length && start < b.length && same(a[start]!, b[start]!)) start++;
	let [endA, endB] = [a.length, b.length];
	while (endA > start && endB > start && same(a[endA - 1]!, b[endB - 1]!))
		[endA, endB] = [endA - 1, endB - 1];
	const [n, m] = [endA - start, endB - start];
	if (n === 0 && m === 0) return [];
	const whole = [{ from: start, length: n, at: start, added: m }];
	if (n === 0 || m === 0) return whole;

	// Myers: how far along each diagonal one gets with d changes.
	const limit = Math.min(n + m, FAR);
	const size = 2 * limit + 1;
	const reach = new Int32Array(size + 2);
	const steps: Int32Array[] = [];
	let done = false;
	for (let d = 0; d <= limit && !done; d++) {
		steps.push(reach.slice(limit - d, limit + d + 3));
		for (let k = -d; k <= d; k += 2) {
			const down = k === -d || (k !== d && reach[limit + k]! < reach[limit + k + 2]!);
			let x = down ? reach[limit + k + 2]! : reach[limit + k]! + 1;
			while (x < n && x - k < m && same(a[start + x]!, b[start + x - k]!)) x++;
			reach[limit + k + 1] = x;
			if (x >= n && x - k >= m) {
				done = true;
				break;
			}
		}
	}
	if (!done) return whole;
	const hunks: Hunk[] = [];
	let [x, y] = [n, m];
	for (let d = steps.length - 1; d > 0; d--) {
		const before = steps[d]!;
		const at = (k: number) => before[k + d + 1]!;
		const k = x - y;
		const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
		const from = down ? k + 1 : k - 1;
		const [px, py] = [at(from), at(from) - from];
		const hunk = { from: start + px, length: down ? 0 : 1, at: start + py, added: down ? 1 : 0 };
		const next = hunks[0];
		if (next && next.from === hunk.from + hunk.length && next.at === hunk.at + hunk.added) {
			hunks[0] = {
				from: hunk.from,
				length: hunk.length + next.length,
				at: hunk.at,
				added: hunk.added + next.added,
			};
		} else hunks.unshift(hunk);
		[x, y] = [px, py];
	}
	return hunks;
}

/** When both changed the same place, `settle` decides, from what was there. */
function combine(
	base: string[],
	mine: string[],
	theirs: string[],
	settle: (base: string[], mine: string[], theirs: string[]) => string[],
): string[] {
	const [ours, others] = [diff(base, mine), diff(base, theirs)];
	const result: string[] = [];
	let at = 0;
	while (ours.length + others.length > 0) {
		const from = Math.min(ours[0]?.from ?? Infinity, others[0]?.from ?? Infinity);
		let to = from;
		const taken: [Hunk[], Hunk[]] = [[], []];
		for (let grew = true; grew;) {
			grew = false;
			for (const [i, list] of [ours, others].entries()) {
				const next = list[0];
				if (!next || (next.from > to && !(next.from === from && to === from))) continue;
				// Touching is not the same place, unless something was put exactly there.
				if (next.from === to && to > from && next.length > 0) continue;
				taken[i]!.push(list.shift()!);
				to = Math.max(to, next.from + next.length);
				grew = true;
			}
		}
		result.push(...base.slice(at, from));
		const side = (hunks: Hunk[], text: string[]) => {
			const [first, last] = [hunks[0]!, hunks.at(-1)!];
			const left = first.at - (first.from - from);
			return text.slice(left, last.at + last.added + (to - last.from - last.length));
		};
		const was = base.slice(from, to);
		const [own, other] = taken;
		if (own.length === 0) result.push(...side(other, theirs));
		else if (other.length === 0) result.push(...side(own, mine));
		else {
			const [m, o] = [side(own, mine), side(other, theirs)];
			result.push(...(m.join("") === o.join("") ? m : settle(was, m, o)));
		}
		at = to;
	}
	result.push(...base.slice(at));
	return result;
}

const lines = (text: string) => text.split(/(?<=\n)/);
const words = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/**
 * Applies what I changed since `base` on top of what others saved. Where we both wrote at the same place, both
 * texts stay. Where we both changed the same words, mine win.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
	if (base === mine || mine === theirs) return theirs;
	if (base === theirs) return mine;
	return combine(lines(base), lines(mine), lines(theirs), (b, m, o) =>
		combine(words(b.join("")), words(m.join("")), words(o.join("")), (was, own, other) => {
			if (was.length === 0) return [...other, ...own];
			// Text added around what the other one changed is not lost.
			return own.length === 0 ? other : own;
		}),
	).join("");
}

import assert from "node:assert/strict";

/** The few checks these tests use, on top of Node's own assertions. */
export function expect(actual: unknown, message?: string) {
	const text = String(actual);
	const list = Array.isArray(actual) ? (actual as unknown[]) : [];
	const has = (part: unknown) =>
		typeof actual === "string" ? actual.includes(String(part)) : list.includes(part);
	return {
		toBe: (expected: unknown) => assert.equal(actual, expected, message),
		toEqual: (expected: unknown) => assert.deepEqual(actual, expected, message),
		toMatchObject: (expected: object) => assert.partialDeepStrictEqual(actual, expected, message),
		toHaveLength: (length: number) => assert.equal((actual as { length: number }).length, length, message),
		toBeGreaterThan: (other: number) => assert.ok(Number(actual) > other, message ?? `${text} > ${other}`),
		toBeLessThan: (other: number) => assert.ok(Number(actual) < other, message ?? `${text} < ${other}`),
		toContain: (part: unknown) =>
			assert.ok(has(part), message ?? `"${text}" should contain "${String(part)}"`),
		not: {
			toContain: (part: unknown) =>
				assert.ok(!has(part), message ?? `"${text}" should not contain "${String(part)}"`),
		},
	};
}

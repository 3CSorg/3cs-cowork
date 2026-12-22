import { it } from "node:test";
import assert from "node:assert/strict";
import { en, fr } from "../web/i18n.ts";

it("builds AI drafts from IDs and the writer's own request", () => {
	for (const language of [en, fr]) {
		assert.match(language.summaryDraft, /push:\{id\}/);
		assert.match(language.changeDraft, /mockup:\{id\}/);
		assert.match(language.changeScreenDraft, /\{screen\}/);
		for (const draft of [language.summaryDraft, language.changeDraft, language.changeScreenDraft])
			assert.doesNotMatch(draft, /\{(?:title|repo|branch)\}/);
	}
});

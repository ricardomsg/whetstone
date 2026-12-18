import { afterAll, describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { objective } from '../src/lib/server/exercises/a4-objective';
import { db, schema } from '../src/lib/server/db';
import { env } from '../src/lib/server/env';
import { getRubric } from '../src/lib/server/judge/rubrics';

const files = readdirSync('rubrics').filter((f) => f.endsWith('.yaml'));

describe('rubric files', () => {
	it('are named after id and version, with weights that sum to 1, anchors 1 to 5 and examples that score every criterion', () => {
		expect(files.length).toBeGreaterThanOrEqual(4);
		for (const f of files) {
			const r = YAML.parse(readFileSync(`rubrics/${f}`, 'utf8'));
			expect(f).toBe(`${r.id}.v${r.version}.yaml`);
			expect(r.criteria.reduce((a: number, c: any) => a + c.weight, 0), f).toBeCloseTo(1, 5);
			for (const c of r.criteria) expect(Object.keys(c.anchors).map(Number).sort(), f).toEqual([1, 2, 3, 4, 5]);
			expect(r.examples.length, f).toBeGreaterThanOrEqual(1);
			for (const ex of r.examples) for (const c of r.criteria) expect(ex.expected.scores[c.key], f).toBeGreaterThanOrEqual(1);
		}
	});
});

describe('a rubric that was used', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ws-rubrics-'));
	const real = env.rubricsDir;
	afterAll(() => {
		env.rubricsDir = real;
		rmSync(dir, { recursive: true, force: true });
	});
	const rubric = (id: string, question: string) => `id: ${id}\nversion: 1\nexercise: A4\nskills: [PR]\nlanguages: [en]\njudge:\n  instructions: Judge it.\ninput:\n  answer: "{{answer}}"\ncriteria:\n  - key: fit\n    weight: 1\n    question: ${question}\n    anchors: { "1": "poor", "5": "good" }\n`;

	it('is refused once its file has changed, while the others go on grading', () => {
		// what the app recorded when it first loaded version 1 of this rubric; its file has been edited since
		db.insert(schema.rubric).values({ id: 'edited', version: 1, hash: 'as-first-loaded', body: rubric('edited', 'Does it fit?') }).run();
		writeFileSync(join(dir, 'edited.v1.yaml'), rubric('edited', 'Does it fit well?'));
		writeFileSync(join(dir, 'kept.v1.yaml'), rubric('kept', 'Does it fit?'));
		env.rubricsDir = dir;
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(() => getRubric('edited')).toThrow(/changed after use/);
		expect(getRubric('kept').criteria[0].question).toBe('Does it fit?');
		log.mockRestore();
	});
});

it('A4 counts duplicates, inflections included, and the flat word, and does not merge words that only share a prefix', () => {
	expect(objective(['significant', 'Significant', 'important', 'key'], 'important')).toEqual({ given: 4, duplicates: 1, sameAsFlat: 1 });
	expect(objective(['mitigate', 'mitigated', 'reduce'], 'lower').duplicates).toBe(1);
	expect(objective(['key', 'keys'], 'x').duplicates).toBe(1); // a short plural
	expect(objective(['signal', 'significant', 'sign'], 'x').duplicates).toBe(0);
});

it('A4 compares a phrase word by word, so a shared first word is not a duplicate', () => {
	expect(objective(['decide on', 'decided on', 'settle on', 'decide', 'make a decision about'], 'make a decision about')).toEqual({ given: 5, duplicates: 1, sameAsFlat: 1 });
	expect(objective(['left it', 'left them'], 'x').duplicates).toBe(0);
});

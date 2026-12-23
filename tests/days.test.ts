// Any day's plan can be opened, done and looked back on. Every text here is invented.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agent, play, reset } from './fake-agent';

vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));
const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { stepsBlock } from '../src/lib/core/coach';
import { addDays, startOfDay } from '../src/lib/core/ids';
import { runCoach } from '../src/lib/server/coach';
import { localDate } from '../src/lib/server/dates';
import { db, schema } from '../src/lib/server/db';
import { env } from '../src/lib/server/env';
import * as E1 from '../src/lib/server/exercises/e1';
import { writeCoach } from '../src/lib/server/journal/store';
import { calendar, dayPlan, pickDay } from '../src/lib/server/planner';
import { ensureCard } from '../src/lib/server/services';

const root = mkdtempSync(join(tmpdir(), 'ws-days-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const TODAY = localDate();
const MISSED = addDays(TODAY, -1);
const noon = (d: string) => startOfDay(d, env.timezone) + 12 * 3600_000;
const task = { title: 'Lead with the ferry', instruction: 'Put the ferry first.', material: '', criteria: ['The ferry comes first'], minutes: 4, kind: 'other' as const };
const file = (name: string) => readFileSync(join(root, 'journal/Whetstone/Coach', `${name}.md`), 'utf8');
const session = (id: string, date: string, plan: object[], createdAt = noon(date)) =>
	db.insert(schema.dailySession).values({ id, date, minutes: 15, lang: 'en', plan: plan.map((p) => ({ reason: 'r', href: '/x', lang: 'en', ...p })), completed: [], createdAt } as any).run();
const attempt = (id: string, o: object) => db.insert(schema.attempt).values({ id, exercise: 'A1', lang: 'en', itemId: 'w1', startedAt: 1, finishedAt: 2, ...o } as any).run();
const state = (date: string) => calendar(date, null).days.find((d) => d.date === date)!.state;

beforeEach(() => {
	rmSync(root, { recursive: true, force: true });
	for (const d of ['journal/Journal', 'journal/Whetstone', 'words']) mkdirSync(join(root, d), { recursive: true });
	Object.assign(env, { journalDir: join(root, 'journal'), ownWordsDir: join(root, 'words'), provider: 'anthropic', anthropicKey: 'k' });
	reset();
	complete.mockReset();
	complete.mockResolvedValue({ text: JSON.stringify({ scores: [{ criterion: 'c', score: 4, why: '' }], verdict: 'v' }), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });
	for (const t of [schema.attempt, schema.dailySession, schema.reviewLog, schema.card, schema.item]) db.delete(t).run();
	db.insert(schema.item)
		.values(['w1', 'w2'].map((id) => ({ id, exercise: 'A1', lang: 'en' as const, target: { w1: 'harbour', w2: 'lantern' }[id], prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true })) as any)
		.run();
	session('first', addDays(TODAY, -40), [{ exercise: 'A1', count: 1 }]);
});

describe('a day that was missed', () => {
	const plan = () => {
		writeCoach(MISSED, '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'WHY', tasks: [task] }]));
		writeCoach(TODAY, '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, title: 'Of today' }] }]));
		return dayPlan(MISSED);
	};
	it('gets the plan the coach made for it, and its exercises count for that day and not for today', async () => {
		const p = plan();
		expect(p).toMatchObject({ past: true, coached: true, plan: { date: MISSED, plan: [{ exercise: 'E1', count: 1, reason: 'WHY' }] } });
		const t = E1.next('en', { dailySessionId: p.plan.id }) as any;
		expect(t.task.title).toBe('Lead with the ferry');
		await E1.submit(t.attemptId, 'The ferry was late.');
		expect(file(`${MISSED} exercises`)).toContain('The ferry was late.');
		expect(dayPlan(MISSED)).toMatchObject({ progress: { 'E1:en': 1 }, done: [{ id: t.attemptId, title: 'Lead with the ferry', score: 75 }] });
		expect(state(MISSED)).toBe('done');
		expect(dayPlan(TODAY)).toMatchObject({ past: false, progress: {}, done: [] });
		expect(E1.next('en')).toMatchObject({ task: { title: 'Of today' } });
	});
	it('reaches the next review, which reads the exercises answered that day whatever day they were set for', async () => {
		const t = E1.next('en', { dailySessionId: plan().plan.id }) as any;
		await E1.submit(t.attemptId, 'The ferry was late.');
		db.update(schema.attempt).set({ finishedAt: noon(TODAY) }).where(eq(schema.attempt.id, t.attemptId)).run();
		writeFileSync(join(root, 'words', `${TODAY}.box.json`), JSON.stringify({ day: TODAY, items: [{ source: 'journal', text: 'A quiet day by the sea' }], dropped: {} }));
		play([{ tool: 'mcp__whetstone__submit_review', input: { summary: 'Fine.', plan: [] } }]);
		await runCoach(TODAY);
		expect(JSON.parse(agent.calls[0].prompt).exerciseWork).toContain('The ferry was late.');
	});
	it('without a review gets a plan from the rules, once', () => {
		const p = dayPlan(addDays(TODAY, -3));
		expect(p.coached).toBe(false);
		expect(p.plan.plan.length).toBeGreaterThan(0);
		expect(dayPlan(addDays(TODAY, -3)).plan.id).toBe(p.plan.id);
	});
});

describe('looking back', () => {
	it('lists what was done for the day, whenever that was, and what was practised outside the plan', () => {
		session('d', MISSED, [{ exercise: 'A1', count: 2 }]);
		attempt('later', { dailySessionId: 'd', startedAt: noon(TODAY), finishedAt: noon(TODAY) });
		attempt('free', { itemId: 'w2', startedAt: noon(MISSED), finishedAt: noon(MISSED) });
		attempt('open', { dailySessionId: 'd', startedAt: noon(MISSED), finishedAt: null });
		attempt('elsewhere', { dailySessionId: 'first', startedAt: noon(MISSED), finishedAt: noon(MISSED) });
		expect(dayPlan(MISSED).done.map((r) => r.id)).toEqual(['free', 'later']);
		expect(dayPlan(TODAY).done).toEqual([]);
		expect(state(MISSED)).toBe('some');
	});
	it('does not reopen a review step of an earlier day for cards that fell due since, but lets one begun today go on', () => {
		ensureCard('w1', []);
		session('d', MISSED, [{ exercise: 'B2', lang: 'mixed', count: 5 }]);
		expect(dayPlan(MISSED).plan.plan[0].count).toBe(1);
		attempt('r', { exercise: 'B2', itemId: 'w2', dailySessionId: 'd', startedAt: noon(MISSED), finishedAt: noon(MISSED) });
		expect(state(MISSED)).toBe('done');
		db.update(schema.attempt).set({ finishedAt: Date.now() }).run();
		expect(dayPlan(MISSED).plan.plan[0].count).toBe(2);
		expect(state(MISSED)).toBe('some');
	});
});

describe('the calendar', () => {
	it('shows a month at a time, between the first day and today, and builds no plan by itself', () => {
		const n = db.select().from(schema.dailySession).all().length;
		const c = calendar(TODAY, null);
		expect(c).toMatchObject({ month: TODAY.slice(0, 7), after: null });
		expect(c.before).not.toBeNull();
		expect(c.days.filter((d) => d.date > TODAY).every((d) => d.state === 'closed')).toBe(true);
		expect(state(MISSED)).toBe('none');
		const first = calendar(TODAY, addDays(TODAY, -40).slice(0, 7));
		expect(first).toMatchObject({ month: addDays(TODAY, -40).slice(0, 7), before: null });
		expect(calendar(TODAY, '2999-01').month).toBe(TODAY.slice(0, 7));
		expect(db.select().from(schema.dailySession).all()).toHaveLength(n);
	});
	it('opens today for anything that is no day gone by', () => {
		for (const bad of [null, '', 'x', '2026-02-31', '2026-13-01', '1999-01-01', addDays(TODAY, 1), `${MISSED}x`]) expect(pickDay(bad), String(bad)).toBe(TODAY);
		expect(pickDay(MISSED)).toBe(MISSED);
	});
});

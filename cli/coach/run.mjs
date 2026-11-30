#!/usr/bin/env node
// Asks the running app for last night's coach review. Run it inside the container, after collect.mjs:
//   docker exec <container> node cli/coach/run.mjs [YYYY-MM-DD | --now] [--force]
// --now reviews the day so far, for today's session.
const day = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const res = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/api/coach`, {
	method: 'POST',
	headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.WS_API_TOKEN ?? ''}` },
	body: JSON.stringify({ day, now: process.argv.includes('--now'), force: process.argv.includes('--force') })
});
const body = await res.json().catch(() => ({}));
console.log(res.status, JSON.stringify(body));
process.exit(res.ok ? 0 : 1);

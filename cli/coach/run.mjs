#!/usr/bin/env node
// Asks the running app for last night's coach review. Run it inside the container, after collect.mjs:
//   docker exec <container> node cli/coach/run.mjs [YYYY-MM-DD | --now] [--force]
// --now reviews the day so far, for today's session.
import { request } from 'node:http';

const day = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
// node:http, because fetch gives up after five minutes without an answer and a review can take longer
const req = request({ host: '127.0.0.1', port: process.env.PORT ?? 3000, path: '/api/coach', method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.WS_API_TOKEN ?? ''}` } }, (res) => {
	let body = '';
	res.setEncoding('utf8');
	res.on('data', (d) => (body += d));
	res.on('close', () => {
		if (!res.complete) {
			console.error('the app stopped before it answered');
			process.exitCode = 1;
		}
	});
	res.on('error', () => {}); // told by close
	res.on('end', () => {
		console.log(res.statusCode, body);
		process.exitCode = res.statusCode >= 200 && res.statusCode < 300 ? 0 : 1;
	});
});
req.on('error', (e) => {
	console.error(e.message);
	process.exitCode = 1;
});
req.end(JSON.stringify({ day, now: process.argv.includes('--now'), force: process.argv.includes('--force') }));

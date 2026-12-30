const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

// A listening socket alone is insufficient: the API must be able to query its DB.
async function waitForReady(url, { signal, timeoutMs = 60000, intervalMs = 300, probeTimeoutMs = 2000 } = {}) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		signal?.throwIfAborted();
		const ready = await new Promise((resolve, reject) => {
			const request = http.get(url, { signal }, response => {
				let body = '';
				response.on('data', chunk => { body += chunk; });
				response.on('end', () => {
					try { resolve(response.statusCode === 200 && JSON.parse(body).status === 'ready'); }
					catch { resolve(false); }
				});
				response.on('error', () => resolve(false));
			});
			request.setTimeout(Math.min(probeTimeoutMs, Math.max(1, deadline - Date.now())), () => request.destroy());
			request.on('error', error => signal?.aborted ? reject(error) : resolve(false));
		});
		if (ready) return;
		await delay(Math.min(intervalMs, Math.max(1, deadline - Date.now())), undefined, { signal });
	}
	throw new Error(`API did not become ready within ${timeoutMs / 1000}s. Check the server/database logs above.`);
}

function probe(url, timeoutMs = 3000) {
	return new Promise(resolve => {
		const request = http.get(url, response => {
			let body = '';
			response.on('data', chunk => { body += chunk; });
			response.on('end', () => {
				let data = null;
				try { data = JSON.parse(body); } catch { /* not JSON */ }
				resolve({ ok: response.statusCode === 200, data });
			});
			response.on('error', () => resolve({ ok: false }));
		});
		request.setTimeout(timeoutMs, () => request.destroy());
		request.on('error', () => resolve({ ok: false }));
	});
}

// nodemon outlives the API it runs. If the API dies and stays down, Vite keeps serving
// a site whose every request fails, so watch it: restart once, then say what to do.
async function superviseApi({ check, restart, log, signal, intervalMs = 3000, failuresBeforeRestart = 4 }) {
	let failures = 0;
	let restarted = false;
	while (!signal.aborted) {
		try { await delay(intervalMs, undefined, { signal }); } catch { return; }
		const alive = await check();
		if (signal.aborted) return;
		if (alive) {
			if (failures >= failuresBeforeRestart) log('[dev] API is back.');
			failures = 0;
			restarted = false;
			continue;
		}
		failures++;
		if (failures === failuresBeforeRestart && !restarted) {
			log('[dev] The API stopped responding, so the site cannot load services. Restarting it…');
			restarted = true;
			await restart();
		} else if (failures === failuresBeforeRestart * 4) {
			log('[dev] The API is still down. Its error is in the log above; it restarts when you save a fix.');
		}
	}
}

async function assertPortAvailable(port) {
	await new Promise((resolve, reject) => {
		// A bind probe can coexist with a dual-stack listener on Windows. Connect
		// to the actual proxy target so an older API cannot satisfy our readiness.
		const probe = net.createConnection({ port, host: '127.0.0.1' });
		probe.once('connect', () => {
			probe.destroy();
			reject(new Error(`Port ${port} is already in use. Stop the existing API before running npm run dev.`));
		});
		probe.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
		probe.setTimeout(1500, () => { probe.destroy(); reject(new Error(`Could not check API port ${port}.`)); });
	});
}

async function stopChild(child) {
	if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
	if (process.platform === 'win32') {
		await new Promise(resolve => {
			const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
			killer.once('error', resolve);
			killer.once('exit', resolve);
		});
	} else {
		try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already exited */ }
	}
}

async function runDev({ root = path.resolve(__dirname, '..'), env = process.env, start, checkPort = assertPortAvailable, readiness = waitForReady, supervise = superviseApi, supervision, log = console.log } = {}) {
	const dotenv = require(path.join(root, 'server/node_modules/dotenv'));
	const envPath = path.join(root, 'server/.env');
	const fileEnv = fs.existsSync(envPath) ? dotenv.parse(fs.readFileSync(envPath)) : {};
	const port = Number(env.PORT || fileEnv.PORT || 3000);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
	await checkPort(port);
	const controller = new AbortController();
	const children = [];
	let childFailure;
	let stopping = false;
	let api;
	const launch = start || ((entry, cwd, childEnv) => spawn(process.execPath, ['--max-http-header-size=16384', entry], {
		cwd, env: childEnv, stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32',
	}));
	const launchChild = (entry, directory, childEnv) => {
		const child = launch(path.join(root, directory, entry), path.join(root, directory), childEnv);
		children.push(child);
		child.once('error', error => { childFailure = error; controller.abort(); });
		child.once('exit', (code, signal) => {
			if (!stopping && !child.replaced) {
				childFailure = new Error(`${directory} exited (${signal || code}).`);
				controller.abort();
			}
		});
		return child;
	};
	const onStop = () => { stopping = true; controller.abort(); };
	process.once('SIGINT', onStop);
	process.once('SIGTERM', onStop);
	try {
		const launchApi = () => { api = launchChild('node_modules/nodemon/bin/nodemon.js', 'server', env); };
		launchApi();
		const target = `http://127.0.0.1:${port}`;
		log('[dev] Waiting for API readiness before starting Vite…');
		await readiness(`${target}/health/ready`, { signal: controller.signal });
		controller.signal.throwIfAborted();
		log('[dev] API ready. Starting Vite.');
		const schema = (await probe(`${target}/health/ready`)).data?.checks?.schema;
		if (schema?.status === 'behind') {
			log(`[dev] The database is missing ${schema.pending.join(', ')}. Pages load, but bookings and payments will fail until you run: npm run migrate:pending --prefix server`);
		}
		launchChild('node_modules/vite/bin/vite.js', 'client', { ...env, TASKGENIE_DEV_API_TARGET: target });
		supervise({
			check: async () => (await probe(`${target}/health/live`)).ok,
			restart: async () => {
				api.replaced = true;
				await stopChild(api);
				if (!stopping) launchApi();
			},
			log, signal: controller.signal, ...supervision,
		}).catch(error => log(`[dev] API watchdog stopped: ${error.message}`));
		await new Promise(resolve => {
			if (controller.signal.aborted) resolve();
			else controller.signal.addEventListener('abort', resolve, { once: true });
		});
	} catch (error) {
		if (!stopping) throw childFailure || error;
	} finally {
		stopping = true;
		controller.abort();
		await Promise.all(children.map(stopChild));
		process.removeListener('SIGINT', onStop);
		process.removeListener('SIGTERM', onStop);
	}
	if (childFailure) throw childFailure;
}

if (require.main === module) runDev().catch(error => { console.error(`[dev] ${error.message}`); process.exitCode = 1; });
module.exports = { waitForReady, superviseApi, runDev };

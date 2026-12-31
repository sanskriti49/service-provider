// node server/scripts/runTests.js a.test.js b.test.js
//
// Runs every file in its own process, a few at a time, and fails if any of them fails.
// "node --test" does the same, but sends results through the stream the tests print to, and
// now and then can't read them back ("Unable to deserialize cloned data"). That failed whole
// CI runs in which every test had passed.
const os = require("node:os");
const { spawn } = require("node:child_process");

const count = (log, label) => Number(log.match(new RegExp(`^# ${label} (\\d+)$`, "m"))?.[1] ?? NaN);

function runFile(file, { cwd, env, timeout }) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, ["--test-reporter=tap", file], { cwd, env, timeout });
		const output = [];
		for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => output.push(chunk));
		let problem;
		child.on("error", (error) => { problem = error.code || "runner-error"; });
		child.on("close", (code, signal) => {
			const log = Buffer.concat(output).toString();
			const [tests, pass, fail, skipped] = ["tests", "pass", "fail", "skipped"].map((label) => count(log, label));
			if (!problem && signal) problem = `stopped by ${signal}`;
			// No summary means the file ended before its tests did, whatever the exit code says.
			if (!problem && Number.isNaN(tests)) problem = "no test summary";
			resolve({ file, log, tests, pass, fail, skipped, exitCode: code, problem, ok: code === 0 && fail === 0 && !problem });
		});
	});
}

async function runTests(files, options = {}) {
	const results = [], queue = files.map((file, index) => ({ file, index }));
	const worker = async () => {
		for (let next; (next = queue.shift());) results[next.index] = await runFile(next.file, { timeout: 210000, env: process.env, ...options });
	};
	await Promise.all(Array.from({ length: Math.max(1, Math.min(4, os.availableParallelism() - 1)) }, worker));
	const sum = (key) => results.reduce((total, result) => total + (result[key] || 0), 0);
	return { ok: results.length > 0 && results.every((result) => result.ok), results, log: results.map((result) => `# ${result.file}\n${result.log}`).join("\n"),
		tests: sum("tests"), pass: sum("pass"), fail: sum("fail"), skipped: sum("skipped"), problem: results.find((result) => result.problem)?.problem };
}

if (require.main === module) runTests(process.argv.slice(2)).then(({ ok, results, tests, pass, fail, skipped }) => {
	for (const result of results) {
		if (!result.ok) console.log(result.log);
		console.log(`${result.ok ? "ok    " : "FAILED"} ${result.file}: ${result.pass || 0} passed, ${result.fail || 0} failed, ${result.skipped || 0} skipped${result.problem ? ` (${result.problem})` : ""}`);
	}
	console.log(`${tests} tests, ${pass} passed, ${fail} failed, ${skipped} skipped`);
	process.exitCode = ok ? 0 : 1;
});

module.exports = { runTests };

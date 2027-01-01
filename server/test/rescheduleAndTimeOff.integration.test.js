// Moving a booking, days off, notes and receipts, through the real routes and a freshly
// migrated PostgreSQL. Nothing here talks to Razorpay.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { Client } = require("pg");

const serverUrl = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !serverUrl) throw new Error("BOOKING_TEST_DATABASE_URL is required");

test("moving bookings, days off, notes and receipts", { skip: !serverUrl, timeout: 100000 }, async (t) => {
	const name = `taskgenie_moves_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Client({ connectionString: serverUrl });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${name}`);
	const url = new URL(serverUrl); url.pathname = `/${name}`;
	Object.assign(process.env, { DATABASE_URL: url.href, DB_SSL_MODE: "disable", JWT_SECRET: "moves-test-secret" });

	const db = require("../config/db");
	let server;
	t.after(async () => {
		if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
		await db.end();
		await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
		await admin.end();
	});
	const log = console.log; console.log = () => {};
	await require("../migrations/create_tables").runMigration().finally(() => { console.log = log; });

	const express = require("express"), jwt = require("jsonwebtoken");
	// These tests book more in a second than a person does in an hour.
	require("../middleware/rateLimiter").bookingLimiter = (_req, _res, next) => next();
	const app = express();
	app.use(express.json());
	app.use("/api/bookings", require("../routes/bookingRoutes"));
	app.use("/api/providers", require("../routes/providerRoutes"));
	app.use("/api/reviews", require("../routes/reviewRoutes"));
	app.use(require("../middleware/errorHandler"));
	server = http.createServer(app);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

	const service = crypto.randomUUID();
	await db.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'House Cleaning','Test',1200,'house-cleaning-test')", [service]);
	const people = {};
	const person = async (key, role) => {
		const id = crypto.randomUUID();
		const customId = `${role === "provider" ? "SRV" : "CUS"}${id.replaceAll("-", "").slice(0, 20).toUpperCase()}`;
		await db.query("INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,$2,$3,'unused',$4,$5,12.3456789,77.3456789)", [id, key, `${key}@example.com`, role, customId]);
		people[key] = { id, customId, token: jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: "1h" }) };
		if (role !== "provider") return;
		await db.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [id]);
		await db.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,1200)", [id, service]);
	};
	const openAllWeek = (key) => db.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) SELECT $1, d, '08:00', '20:00' FROM generate_series(0, 6) d", [people[key].id]);
	for (const [key, role] of [["asha", "customer"], ["bina", "customer"], ["ravi", "provider"], ["sara", "provider"], ["nila", "provider"]]) await person(key, role);
	await openAllWeek("ravi"); await openAllWeek("sara");

	const call = async (who, method, path, body, headers = {}) => {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method, body: body && JSON.stringify(body),
			headers: { "Content-Type": "application/json", ...(who && { Authorization: `Bearer ${people[who].token}` }), ...headers },
		});
		return { status: res.status, data: await res.json() };
	};
	const { indiaDate } = require("../services/bookingSchedule");
	const inDays = (n) => new Date(new Date(`${indiaDate()}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
	const book = async (who, date, start_time, extra = {}) => {
		const res = await call(who, "POST", "/api/bookings", { provider_id: people.ravi.id, service_id: service, date, start_time,
			address: "Test service address", payment_method: "cod", latitude: 12.3456789, longitude: 77.3456789, ...extra });
		assert.equal(res.status, 201, JSON.stringify(res.data));
		return res.data.booking.booking_id;
	};
	const row = async (id) => (await db.query("SELECT *, TO_CHAR(date,'YYYY-MM-DD') AS day, TO_CHAR(start_time,'HH24:MI') AS start, TO_CHAR(end_time,'HH24:MI') AS finish FROM bookings WHERE booking_id=$1", [id])).rows[0];
	// Past or imminent jobs can't be booked through the API, so they are written directly.
	const insert = async (fields = {}) => {
		const b = { starts: "3 days", status: "confirmed", method: "cod", payment: "pending", paid: null, provider: "sara", ...fields };
		return (await db.query(`INSERT INTO bookings (user_id,provider_id,service_id,date,start_time,end_time,address,price,status,payment_method,payment_status,otp,completion_otp,latitude,longitude,razorpay_order_id,razorpay_payment_id)
			SELECT $1,$2,$3,t::date,date_trunc('minute',t)::time,LEAST(date_trunc('minute',t)::time + INTERVAL '1 minute', '23:59:59'::time),'Test service address',1200,$5,$6,$7,'1111','2222',12.3456789,77.3456789,$8,$9
			FROM (SELECT (NOW() AT TIME ZONE 'Asia/Kolkata') + $4::interval AS t) x RETURNING booking_id`,
			[people.asha.id, people[b.provider].id, service, b.starts, b.status, b.method, b.payment, b.paid && `order_${b.paid}`, b.paid && `pay_${b.paid}`])).rows[0].booking_id;
	};
	const move = (who, id, date, start_time) => call(who, "POST", `/api/bookings/${id}/reschedule`, { date, start_time });
	const options = (who, id) => call(who, "GET", `/api/bookings/${id}/reschedule`);
	const setStatus = (who, id, status, extra = {}) => call(who, "PUT", `/api/bookings/${id}/status`, { status, ...extra });

	await t.test("a customer moves a booking; price, codes and status stay, and everyone is told", async () => {
		const id = await book("asha", inDays(3), "10:00");
		assert.equal((await setStatus("ravi", id, "confirmed")).status, 200);
		await db.query("INSERT INTO booking_reminders(booking_id,kind) VALUES($1,'day_before')", [id]);
		const before = await row(id);

		const { status, data } = await options("asha", id);
		assert.equal(status, 200);
		assert.deepEqual([data.can_move, data.moves_left, data.current.date, data.current.start], [true, 2, inDays(3), "10:00"]);
		assert.equal(data.days.length, 14);
		const sameDay = data.days.find((day) => day.date === inDays(3)).slots.map((slot) => slot.start);
		assert.ok(sameDay.includes("11:00"), "its own slot doesn't block the hour after it");
		assert.ok(!sameDay.includes("10:00"), "where it already is isn't a choice");

		const moved = await move("asha", id, inDays(5), "14:00");
		assert.equal(moved.status, 200, JSON.stringify(moved.data));
		const after = await row(id);
		assert.deepEqual([after.day, after.start, after.reschedule_count], [inDays(5), "14:00", 1]);
		assert.ok(after.finish > after.start);
		for (const field of ["status", "price", "otp", "completion_otp", "payment_status", "address"]) assert.equal(after[field], before[field], field);

		const { data: { events } } = await call("ravi", "GET", `/api/bookings/${id}/timeline`);
		assert.deepEqual([events.at(-1).kind, events.at(-1).from_value, events.at(-1).to_value, events.at(-1).actor],
			["rescheduled", `${inDays(3)} 10:00`, `${inDays(5)} 14:00`, "customer"]);
		const queued = (await db.query("SELECT event_type, payload FROM notification_outbox WHERE payload::text LIKE '%moved%' ORDER BY created_at")).rows;
		assert.deepEqual(queued.filter((m) => m.event_type === "SEND_NOTIFICATION").map((m) => m.payload.userId), [people.ravi.id]);
		assert.deepEqual(queued.filter((m) => m.event_type === "SEND_EMAIL").map((m) => m.payload.email).sort(), ["asha@example.com", "ravi@example.com"]);
		assert.equal((await db.query("SELECT 1 FROM booking_reminders WHERE booking_id=$1", [id])).rowCount, 0, "reminders go out again for the new time");

		// The answer got lost and the app asked again.
		assert.equal((await move("asha", id, inDays(5), "14:00")).status, 200);
		assert.equal((await row(id)).reschedule_count, 1);

		// The old time is open to others, the new one isn't.
		await book("bina", inDays(3), "10:00");
		const clash = await call("bina", "POST", "/api/bookings", { provider_id: people.ravi.id, service_id: service, date: inDays(5), start_time: "14:00", address: "Test service address", payment_method: "cod", latitude: 12.3456789, longitude: 77.3456789 });
		assert.equal(clash.status, 409);

		assert.equal((await move("asha", id, inDays(6), "09:00")).status, 200);
		const third = await move("asha", id, inDays(7), "09:00");
		assert.equal(third.status, 409);
		assert.match(third.data.message, /moved 2 times/);
		assert.deepEqual([(await options("asha", id)).data.can_move, (await row(id)).day], [false, inDays(6)]);
		await setStatus("asha", id, "cancelled");
	});

	await t.test("only the customer on the booking can move it", async () => {
		const id = await book("asha", inDays(4), "09:00");
		for (const [who, status] of [["bina", 404], ["ravi", 403], [null, 401]]) {
			assert.equal((await options(who, id)).status, status, `options for ${who}`);
			assert.equal((await move(who, id, inDays(5), "09:00")).status, status, `move by ${who}`);
		}
		assert.equal((await move("asha", crypto.randomUUID(), inDays(5), "09:00")).status, 404);
		assert.equal((await row(id)).day, inDays(4));
		await setStatus("asha", id, "cancelled");
	});

	await t.test("times that can't be booked can't be moved to either", async () => {
		const id = await book("asha", inDays(4), "09:00");
		for (const [date, time, status] of [[inDays(5), "06:00", 409], [inDays(5), "19:30", 409], [inDays(14), "10:00", 400], [inDays(-1), "10:00", 400], ["2040-02-30", "10:00", 400], [inDays(5), "25:00", 400], [undefined, "10:00", 400]]) {
			assert.equal((await move("asha", id, date, time)).status, status, `${date} ${time}`);
		}
		assert.deepEqual([(await row(id)).day, (await row(id)).reschedule_count], [inDays(4), 0]);
		await setStatus("asha", id, "cancelled");
	});

	await t.test("bookings that are late, over, unpaid or in question stay where they are", async () => {
		const fixed = {
			"accepted and starting soon": [{ starts: "90 minutes" }, /up to 2 hours before/],
			"already started": [{ starts: "-10 minutes", status: "pending" }, /start time has passed/],
			"in progress": [{ starts: "-20 minutes", status: "in_progress" }, /already started/],
			"finished": [{ starts: "-2 days", status: "completed" }, /already over/],
			"payment in question": [{ status: "booked", method: "online", payment: "disputed", paid: "dispute" }, /being looked into/],
		};
		for (const [label, [fields, reason]] of Object.entries(fixed)) {
			const id = await insert(fields), before = await row(id);
			const { data } = await options("asha", id);
			assert.equal(data.can_move, false, label);
			assert.match(data.reason, reason, label);
			const refused = await move("asha", id, inDays(5), "09:00");
			assert.equal(refused.status, 409, label);
			assert.deepEqual([(await row(id)).day, (await row(id)).start], [before.day, before.start], label);
			await db.query("DELETE FROM bookings WHERE booking_id=$1", [id]);
		}
	});

	await t.test("an accepted job can't be moved to right now", async () => {
		const id = await insert({ starts: "3 days" });
		const { rows: [soon] } = await db.query("SELECT TO_CHAR(x, 'YYYY-MM-DD') AS date, TO_CHAR(x, 'HH24:MI') AS start FROM (SELECT (NOW() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '100 minutes' AS x) s");
		const refused = await move("asha", id, soon.date, soon.start);
		assert.equal(refused.status, 400);
		assert.match(refused.data.message, /at least 2 hours from now/);
		await db.query("DELETE FROM bookings WHERE booking_id=$1", [id]);
	});

	await t.test("a paid booking moves without touching the payment", async () => {
		const id = await insert({ starts: "3 days", status: "booked", method: "online", payment: "paid", paid: "moving" });
		assert.equal((await move("asha", id, inDays(8), "10:00")).status, 200);
		const after = await row(id);
		assert.deepEqual([after.day, after.status, after.payment_status, after.razorpay_payment_id], [inDays(8), "booked", "paid", "pay_moving"]);
		assert.equal((await db.query("SELECT 1 FROM booking_refunds WHERE booking_id=$1", [id])).rowCount, 0);
	});

	await t.test("two customers moving to one slot: one gets it", async () => {
		const ids = [await book("asha", inDays(9), "08:00"), await book("bina", inDays(10), "08:00")];
		const results = await Promise.all([move("asha", ids[0], inDays(11), "12:00"), move("bina", ids[1], inDays(11), "12:00")]);
		assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
		const placed = await Promise.all(ids.map(row));
		assert.equal(placed.filter((b) => b.day === inDays(11)).length, 1);
		for (const [i, who] of ["asha", "bina"].entries()) await setStatus(who, ids[i], "cancelled");
	});

	await t.test("bookings trading days don't block each other, and double taps count once", async () => {
		const a = await book("asha", inDays(9), "08:00"), b = await book("bina", inDays(10), "08:00");
		const swap = await Promise.all([move("asha", a, inDays(10), "15:00"), move("bina", b, inDays(9), "15:00")]);
		assert.deepEqual(swap.map((r) => r.status), [200, 200], JSON.stringify(swap.map((r) => r.data)));
		const taps = await Promise.all(Array.from({ length: 4 }, () => move("asha", a, inDays(12), "15:00")));
		assert.ok(taps.some((r) => r.status === 200) && taps.every((r) => [200, 409].includes(r.status)), JSON.stringify(taps.map((r) => r.data)));
		assert.deepEqual([(await row(a)).day, (await row(a)).reschedule_count], [inDays(12), 2]);
		await setStatus("asha", a, "cancelled"); await setStatus("bina", b, "cancelled");
	});

	await t.test("a provider can't accept a time they haven't seen", async () => {
		const id = await book("asha", inDays(4), "09:00");
		await move("asha", id, inDays(6), "16:00");
		const stale = await setStatus("ravi", id, "confirmed", { seen_date: inDays(4), seen_start_time: "09:00:00" });
		assert.equal(stale.status, 409);
		assert.match(stale.data.message, /changed the time/);
		assert.equal((await setStatus("ravi", id, "confirmed", { seen_date: inDays(6), seen_start_time: "16:00:00" })).status, 200);
		await setStatus("asha", id, "cancelled");
	});

	await t.test("moving a request gives the provider a new day to answer", async () => {
		const automation = require("../services/bookingAutomation").createBookingAutomation({ db, publish: async () => {} });
		const id = await book("asha", inDays(4), "09:00"), untouched = await book("bina", inDays(4), "15:00");
		await db.query("UPDATE bookings SET created_at = NOW() - INTERVAL '23 hours' WHERE booking_id = ANY($1)", [[id, untouched]]);
		await move("asha", id, inDays(6), "16:00");
		await db.query("UPDATE bookings SET created_at = NOW() - INTERVAL '25 hours' WHERE booking_id = ANY($1)", [[id, untouched]]);
		await automation.lapseUnanswered();
		assert.deepEqual([(await row(id)).status, (await row(untouched)).status], ["pending", "expired"]);
		await setStatus("asha", id, "cancelled");
	});

	await t.test("days off close the calendar, keep booked jobs and can be opened again", async () => {
		const path = `/api/providers/v1/${people.ravi.customId}/time-off`;
		const kept = await book("asha", inDays(6), "10:00");
		const added = await call("ravi", "POST", path, { from: inDays(5), to: inDays(8), note: "Family wedding" });
		assert.equal(added.status, 201, JSON.stringify(added.data));
		assert.deepEqual(added.data, { time_off: [{ from: inDays(5), to: inDays(8), days: 4, note: "Family wedding" }], jobs_still_booked: 1 });
		assert.equal((await row(kept)).status, "pending", "nothing is cancelled behind anyone's back");

		const calendar = await call(null, "GET", `/api/providers/v1/${people.ravi.id}/availability?lat=12.3456789&lng=77.3456789&service_id=${service}&days=10`);
		const free = Object.fromEntries(calendar.data.availability.map((day) => [day.date, day.free_slots.length]));
		for (const n of [5, 6, 7, 8]) assert.equal(free[inDays(n)], 0, `day ${n}`);
		assert.ok(free[inDays(9)] > 0);
		const id = await book("bina", inDays(9), "10:00");
		assert.equal((await move("bina", id, inDays(7), "10:00")).status, 409, "a booking can't be moved onto a day off");
		const profile = await call(null, "GET", `/api/providers/v1/${people.ravi.customId}`);
		assert.ok(!JSON.stringify(profile.data).includes("wedding"), "the reason is the provider's own business");

		// Opening the middle leaves two stretches; adding an overlapping one doesn't fail.
		assert.deepEqual((await call("ravi", "DELETE", `${path}?from=${inDays(6)}&to=${inDays(6)}`)).data.time_off.map((s) => [s.from, s.to]), [[inDays(5), inDays(5)], [inDays(7), inDays(8)]]);
		assert.equal((await call("ravi", "POST", path, { from: inDays(5), to: inDays(7) })).status, 201);
		const { data } = await call("ravi", "DELETE", `${path}?from=${inDays(0)}&to=${inDays(20)}`);
		assert.deepEqual(data.time_off, []);
		assert.equal((await move("bina", id, inDays(7), "10:00")).status, 200);
		await setStatus("asha", kept, "cancelled"); await setStatus("bina", id, "cancelled");
	});

	await t.test("days off are checked, and belong to the provider", async () => {
		const path = `/api/providers/v1/${people.ravi.id}/time-off`;
		for (const body of [{}, { from: inDays(-1) }, { from: inDays(5), to: inDays(4) }, { from: inDays(1), to: inDays(90) }, { from: inDays(400) }, { from: "soon" }, { from: inDays(1), note: "x".repeat(121) }]) {
			assert.equal((await call("ravi", "POST", path, body)).status, 400, JSON.stringify(body));
		}
		for (const [who, status] of [["sara", 403], ["asha", 403], [null, 401]]) {
			for (const method of ["GET", "POST", "DELETE"]) assert.equal((await call(who, method, `${path}?from=${inDays(1)}`, method === "POST" ? { from: inDays(1) } : undefined)).status, status, `${method} by ${who}`);
		}
		assert.deepEqual((await call("ravi", "GET", path)).data, { time_off: [] });
	});

	await t.test("a day off and a booking made at the same moment can't both miss each other", async () => {
		const path = `/api/providers/v1/${people.ravi.id}/time-off`;
		for (let round = 0; round < 4; round++) {
			const date = inDays(10 + (round % 2));
			const [off, booked] = await Promise.all([
				call("ravi", "POST", path, { from: date }),
				call("asha", "POST", "/api/bookings", { provider_id: people.ravi.id, service_id: service, date, start_time: "10:00", address: "Test service address", payment_method: "cod", latitude: 12.3456789, longitude: 77.3456789 }),
			]);
			assert.equal(off.status, 201);
			assert.equal(booked.status === 201 ? 1 : 0, off.data.jobs_still_booked, "a booking that got in is counted for the provider");
			if (booked.status === 201) await setStatus("asha", booked.data.booking.booking_id, "cancelled");
			await call("ravi", "DELETE", `${path}?from=${date}`);
		}
	});

	await t.test("a note reaches the provider and is part of the booking attempt", async () => {
		const body = { provider_id: people.ravi.id, service_id: service, date: inDays(3), start_time: "17:00", address: "Test service address", payment_method: "cod", latitude: 12.3456789, longitude: 77.3456789 };
		const attempt = (customer_note) => call("asha", "POST", "/api/bookings", { ...body, customer_note }, { "Idempotency-Key": "note-attempt" });
		assert.equal((await attempt("x".repeat(501))).status, 400);
		const made = await attempt("  Gate code 42, dog is friendly  ");
		assert.equal(made.status, 201, JSON.stringify(made.data));
		assert.equal((await attempt("Gate code 42, dog is friendly")).status, 200, "the same attempt again");
		assert.equal((await attempt("Something else")).status, 409);
		const id = made.data.booking.booking_id;
		for (const [who, path] of [["ravi", "/api/bookings/provider/list"], ["asha", "/api/bookings/user/history"]]) {
			const mine = (await call(who, "GET", path)).data.data.find((b) => b.booking_id === id);
			assert.equal(mine.customer_note, "Gate code 42, dog is friendly", who);
		}
		await setStatus("asha", id, "cancelled");
		assert.equal((await row(await book("asha", inDays(3), "17:00", { customer_note: "" }))).customer_note, null);
	});

	await t.test("a provider's day is listed in the order it happens", async () => {
		await insert({ starts: "5 days" });
		await db.query("UPDATE bookings SET status='cancelled' WHERE provider_id=$1", [people.ravi.id]);
		for (const [who, time] of [["asha", "15:00"], ["bina", "09:00"], ["asha", "12:00"]]) await book(who, inDays(4), time);
		const { data } = await call("ravi", "GET", "/api/bookings/provider/list?type=upcoming");
		assert.deepEqual(data.data.map((b) => b.start_time.slice(0, 5)), ["09:00", "12:00", "15:00"]);
	});

	await t.test("receipts show what was paid and what came back, to the customer only", async () => {
		const receipt = (who, id) => call(who, "GET", `/api/bookings/${id}/receipt`);
		const cash = await insert({ starts: "-1 days", status: "completed", payment: "paid" });
		const online = await insert({ starts: "4 days", status: "cancelled", method: "online", payment: "partially_refunded", paid: "receipt" });
		await db.query("INSERT INTO booking_refunds(booking_id,payment_id,request_key,amount_paise,state) VALUES($1,'pay_receipt','cancellation',96000,'processed')", [online]);
		const upcoming = await insert({ starts: "6 days" });
		const paid = await receipt("asha", cash);
		assert.equal(paid.status, 200, JSON.stringify(paid.data));
		assert.deepEqual([paid.data.price_paise, paid.data.refunded_paise, paid.data.total_paise, paid.data.provider, paid.data.customer], [120000, 0, 120000, "sara", "asha"]);
		const partly = (await receipt("asha", online)).data;
		assert.deepEqual([partly.refunded_paise, partly.total_paise, partly.payment_id], [96000, 24000, "pay_receipt"]);
		assert.equal((await receipt("asha", upcoming)).status, 409);
		assert.equal((await receipt("bina", cash)).status, 404);
		assert.equal((await receipt("sara", cash)).status, 403);
		assert.equal((await receipt(null, cash)).status, 401);
	});

	await t.test("profiles show saved hours only, and never where a provider lives", async () => {
		const nila = (await call(null, "GET", `/api/providers/v1/${people.nila.customId}`)).data.provider;
		assert.deepEqual([nila.availability, nila.slots], [[], []], "hours nobody saved aren't shown");
		const ravi = (await call(null, "GET", `/api/providers/v1/${people.ravi.customId}`)).data.provider;
		assert.equal(ravi.availability.length, 7);
		const search = await call(null, "GET", "/api/providers/v1?lat=12.4&lng=77.4&service=house-cleaning-test");
		assert.ok(search.data.length >= 2);
		for (const shown of [nila, ravi, ...search.data]) assert.ok(!JSON.stringify(shown).includes("3456789"), "exact coordinates were published");
		assert.ok(search.data.every((p) => Number.isInteger(Math.round(p.distance_km * 1e6) / 1e5)), "distances are rounded to 100 m");
	});

	await t.test("working hours are checked before they are saved", async () => {
		const save = (availability) => call("nila", "PUT", `/api/providers/v1/${people.nila.customId}`, { availability });
		for (const bad of [[{ day: 9, start: "09:00", end: "18:00" }], [{ day: 1, start: "18:00", end: "09:00" }], [{ day: 1, start: "morning", end: "18:00" }], [{ day: 1 }]]) {
			const refused = await save(bad);
			assert.equal(refused.status, 400, JSON.stringify(bad));
		}
		assert.equal((await save([{ day: 1, start: "09:00", end: "18:00" }, { day: 2, start: "10:00", end: "14:00" }, { day: 1, start: "09:00", end: "18:00" }])).status, 200);
		const { data: { provider } } = await call(null, "GET", `/api/providers/v1/${people.nila.customId}`);
		assert.deepEqual(provider.availability, [{ day: 1, start: "09:00", end: "18:00" }, { day: 2, start: "10:00", end: "14:00" }]);
		assert.ok(provider.slots.length > 30 && provider.slots.every((slot) => slot.end > slot.start));
		assert.equal((await save([])).status, 200);
		assert.deepEqual((await call(null, "GET", `/api/providers/v1/${people.nila.customId}`)).data.provider.slots, []);
	});

	await t.test("no reviews means no score, and bad reviews aren't shown as perfect ones", async () => {
		const stats = async () => { const { data } = await call(null, "GET", `/api/reviews/provider/${people.sara.id}`); return [data.total_reviews, data.average_rating, data.satisfaction_rate]; };
		assert.deepEqual(await stats(), [0, null, null]);
		const all = (await call(null, "GET", "/api/reviews")).data;
		assert.deepEqual([all.total_reviews, all.average_rating, all.satisfaction_rate], [0, null, null]);
		const job = await insert({ starts: "-1 days", status: "completed", payment: "paid" });
		const sent = await call("asha", "POST", "/api/reviews", { booking_id: job, rating: 1, comment: "" });
		assert.equal(sent.status, 201, JSON.stringify(sent.data));
		assert.deepEqual(await stats(), [1, 1, 0]);
		const { rows } = await db.query("SELECT payload->>'message' AS message FROM notification_outbox WHERE payload->>'type'='review_received'");
		assert.deepEqual(rows.map((r) => r.message), ["asha rated you 1 star."]);
	});
});

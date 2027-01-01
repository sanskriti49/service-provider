const Joi = require("joi");
const db = require("../config/db");
const { withTransaction } = require("../utils/transaction");
const { lockSchedule, activeBookingPredicate } = require("../utils/bookingLifecycle");
const { indiaDate } = require("../services/bookingSchedule");
const { validDate } = require("../utils/location");

const MAX_DAYS = 60;
const MAX_AHEAD_DAYS = 365;
const DAY_MS = 86400000;
const day = Joi.string().custom(validDate);
const range = Joi.object({ from: day.required(), to: day.default(Joi.ref("from")), note: Joi.string().trim().max(120).allow("").default("") });

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / DAY_MS);
const addDays = (date, count) => new Date(new Date(`${date}T00:00:00Z`).getTime() + count * DAY_MS).toISOString().slice(0, 10);

/** One row per day is what the scheduler reads; people think in stretches. */
function joinDays(rows) {
	const stretches = [];
	for (const { date, note } of rows) {
		const last = stretches.at(-1);
		if (last && last.note === (note || "") && daysBetween(last.to, date) === 1) { last.to = date; last.days++; }
		else stretches.push({ from: date, to: date, days: 1, note: note || "" });
	}
	return stretches;
}

const upcoming = async (connection, providerId) => joinDays((await connection.query(
	"SELECT TO_CHAR(date, 'YYYY-MM-DD') AS date, note FROM provider_date_exceptions WHERE provider_id = $1 AND NOT is_available AND date >= $2::date ORDER BY date",
	[providerId, indiaDate()])).rows);

// The ownership check only resolves the id for providers; administrators pass it straight through.
const providerOf = async (req) => {
	if (req.resolvedProviderId) return req.resolvedProviderId;
	const { rows: [row] } = await db.query("SELECT id FROM users WHERE (id::text = $1 OR custom_id = $1) AND role = 'provider'", [req.params.id]);
	if (!row) throw Object.assign(new Error("Provider not found"), { status: 404 });
	return row.id;
};

async function listTimeOff(req, res) {
	res.json({ time_off: await upcoming(db, await providerOf(req)) });
}

/** Closes days to new bookings. Jobs already booked on them stay: cancelling is a separate, deliberate step. */
async function addTimeOff(req, res) {
	const { error, value } = range.validate(req.body ?? {});
	if (error) return res.status(400).json({ error: "Choose a first and a last day off." });
	const { from, to, note } = value, today = indiaDate(), length = daysBetween(from, to) + 1;
	if (length < 1) return res.status(400).json({ error: "The last day off can't be before the first." });
	if (from < today) return res.status(400).json({ error: "Days off can't start in the past." });
	if (length > MAX_DAYS) return res.status(400).json({ error: `Add up to ${MAX_DAYS} days off at a time.` });
	if (daysBetween(today, to) > MAX_AHEAD_DAYS) return res.status(400).json({ error: "Days off can be added up to a year ahead." });
	const providerId = await providerOf(req);
	const answer = await withTransaction(async (client) => {
		// Taking each day's booking lock means a booking being made right now either lands first
		// and is counted below, or sees the day closed.
		for (let i = 0; i < length; i++) await lockSchedule(client, providerId, addDays(from, i));
		await client.query(`INSERT INTO provider_date_exceptions (provider_id, date, is_available, note)
			SELECT $1, d::date, FALSE, NULLIF($4, '') FROM generate_series($2::date, $3::date, INTERVAL '1 day') d
			ON CONFLICT (provider_id, date) DO UPDATE SET is_available = FALSE, override_slots = NULL, note = EXCLUDED.note`, [providerId, from, to, note]);
		const { rows } = await client.query(`SELECT COUNT(*)::int AS jobs FROM bookings WHERE provider_id = $1 AND date BETWEEN $2::date AND $3::date AND ${activeBookingPredicate}`, [providerId, from, to]);
		return { time_off: await upcoming(client, providerId), jobs_still_booked: rows[0].jobs };
	});
	res.status(201).json(answer);
}

/** Opens the days again. The weekly hours apply as before. */
async function removeTimeOff(req, res) {
	const { error, value } = range.validate({ from: req.query.from, to: req.query.to });
	if (error) return res.status(400).json({ error: "Choose which days to open again." });
	const providerId = await providerOf(req);
	await db.query("DELETE FROM provider_date_exceptions WHERE provider_id = $1 AND NOT is_available AND date BETWEEN $2::date AND $3::date", [providerId, value.from, value.to]);
	res.json({ time_off: await upcoming(db, providerId) });
}

module.exports = { listTimeOff, addTimeOff, removeTimeOff, joinDays };

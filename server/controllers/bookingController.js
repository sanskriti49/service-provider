const Razorpay = require("razorpay");
const crypto = require("crypto");
const db = require("../config/db");
const eventQueue = require("../utils/eventQueue");
const { bookingsTotal } = require("../utils/metrics");
const { getPriceDetails } = require("../utils/pricing");
const { sendNotification, emitNotification } = require("../utils/notificationService");
const { acquireLock, releaseLock } = require("../utils/distributedLock");
const { createProtectedBreaker } = require("../utils/circuitBreaker");
const { isTemporaryDbError, sendBusy } = require("../utils/dbErrors");
const { readPage, contains } = require("../utils/params");

const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
	? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
	: { orders: { create: async () => { throw new BookingError(503, "Online payments are not configured"); } } };

if (razorpay.api?.rq) razorpay.api.rq.defaults.timeout = 8000;

const razorpayOrderBreaker = createProtectedBreaker(
	(opts) => razorpay.orders.create(opts),
	{
		name: "razorpay-orders",
		timeout: 5000,
		errorThresholdPercentage: 50,
		resetTimeout: 20000,
	},
);

BigInt.prototype.toJSON = function () {
	return this.toString();
};

const { BookingError, upcomingPredicate, assertTransition, serializeBooking, generateOtp, lockBooking } = require("../utils/bookingLifecycle");
const { createPaymentService, verifyHmac, amountInPaise } = require("../services/paymentService");
const financialLedger = require("../services/financialLedger");
const paymentService = createPaymentService({
	db,
	gateway: razorpay,
	ledger: financialLedger,
	notify: async (booking, client) => {
		if (typeof eventQueue.publish === "function") {
			await eventQueue.publish("SEND_NOTIFICATION", {
				userId: booking.provider_id,
				title: "New paid booking",
				message: "A payment was captured for your booking.",
				type: "booking_created",
				notifData: { booking_id: booking.booking_id },
			}, { client });
			await eventQueue.publish("SEND_NOTIFICATION", {
				userId: booking.user_id,
				title: "Booking paid",
				message: "Your payment was captured and your slot reserved.",
				type: "booking_created",
				notifData: { booking_id: booking.booking_id },
			}, { client });
		} else {
			await sendNotification({ userId: booking.provider_id, title: "New paid booking", message: "A payment was captured for your booking.", type: "booking_created", data: { booking_id: booking.booking_id } }, client);
			await sendNotification({ userId: booking.user_id, title: "Booking paid", message: "Your payment was captured and your slot reserved.", type: "booking_created", data: { booking_id: booking.booking_id } }, client);
		}
	},
});
function respondError(res, error) { if (isTemporaryDbError(error)) { console.warn(JSON.stringify({ event: "database_busy", code: error.code || error.message })); return sendBusy(res, "message"); } if (!error.status) console.error("Booking operation failed:", error.code || error.name, error.message); return res.status(error.status || 500).json({ message: error.status ? error.message : "Operation failed. Please retry." }); }
const TIME_LIMIT_MINUTES = 10;

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveProviderId(clientOrPool, idOrCustomId) {
	if (!idOrCustomId) return null;
	const value = String(idOrCustomId).trim();
	let result;
	if (UUID_REGEX.test(value)) {
		result = await clientOrPool.query(
			`SELECT id FROM users WHERE id = $1::uuid AND role = 'provider'`,
			[value],
		);
	} else {
		result = await clientOrPool.query(
			`SELECT id FROM users WHERE custom_id = $1 AND role = 'provider'`,
			[value],
		);
	}
	return result.rows[0]?.id ?? null;
}

async function createBooking(req, res) {
    const Joi = require("joi");
    const schema = Joi.object({
        provider_id: Joi.string().required(), service_id: Joi.string().required(),
        date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}(?:T.*)?$/).custom((value,helpers)=>require("../utils/location").validDate(value.slice(0,10),helpers)).required(),
        start_time: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/).required(),
        end_time: Joi.string().optional(), address: Joi.string().trim().min(5).max(1000).required(),
        payment_method: Joi.string().valid("online", "cod", "cash").default("cod"),
        latitude: Joi.number().min(-90).max(90).required(), longitude: Joi.number().min(-180).max(180).required(),
        customer_note: Joi.string().trim().max(500).allow("", null).messages({ "string.max": "Keep the note to 500 characters." }),
        price: Joi.any().strip(), radius: Joi.number().min(1).max(500).default(require("../utils/location").DEFAULT_RADIUS_KM),
    }).with("radius","latitude").with("radius","longitude").custom(require("../utils/location").pairedCoordinates);
    const { error, value } = schema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });
    const rawKey = req.headers?.["idempotency-key"];
    if (rawKey !== undefined && (typeof rawKey !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(rawKey))) {
        return res.status(400).json({ message: "Invalid Idempotency-Key header" });
    }
    const providerId = await resolveProviderId(db, value.provider_id);
    if (!providerId) return res.status(404).json({ message: "Provider not found" });
    const date = value.date.slice(0, 10);
    const method = value.payment_method === "cash" ? "cod" : value.payment_method;
    const note = value.customer_note || null;
    // The note joins the hash only when there is one, so attempts started before notes existed still match.
    const hashRequest = (service, day, time, address, paymentMethod, latitude, longitude, radius, customerNote) =>
        crypto.createHash("sha256").update(JSON.stringify([
            providerId, String(service), day, String(time).slice(0, 5), address,
            paymentMethod, Number(latitude), Number(longitude), Number(radius), ...(customerNote ? [customerNote] : []),
        ])).digest("hex");
    const requestHash = hashRequest(value.service_id, date, value.start_time, value.address, method, value.latitude, value.longitude, value.radius, note);
    const keyHash = rawKey && crypto.createHash("sha256").update(`${req.user.id}:${rawKey}`).digest("hex");
    const bookingId = keyHash
        ? `${keyHash.slice(0, 8)}-${keyHash.slice(8, 12)}-4${keyHash.slice(13, 16)}-a${keyHash.slice(17, 20)}-${keyHash.slice(20, 32)}`
        : crypto.randomUUID();
    async function findReplay(connection, legacy = false) {
        if (!rawKey) return null;
        const { rows } = await connection.query(
            "SELECT *, TO_CHAR(date, 'YYYY-MM-DD') AS date_string FROM bookings WHERE booking_id = $1 AND user_id = $2",
            [legacy ? rawKey : bookingId, req.user.id],
        );
        const existing = rows[0];
        if (!existing) return null;
        const storedHash = existing.request_hash || hashRequest(existing.service_id, existing.date_string || String(existing.date).slice(0, 10),
            existing.start_time, existing.address, existing.payment_method, existing.latitude, existing.longitude, existing.search_radius_km, existing.customer_note);
        if (existing.provider_id !== providerId || storedHash !== requestHash) {
            throw new BookingError(409, "This booking attempt key was already used with different details");
        }
        return existing;
    }
    function sendReplay(existing) {
        // An online replay must go through the gateway-aware resume operation.
        const booking = serializeBooking(existing, req.user);
        delete booking.razorpay_order_id;
        return res.status(200).json({ booking, duplicate: true, razorpay_order: null });
    }
    let lock;
    let client;
    try {
        const existing = await findReplay(db) || (UUID_REGEX.test(rawKey || "") && await findReplay(db, true));
        if (existing) return sendReplay(existing);
        if (method === "online" && (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET === "placeholder_secret")) {
            throw new BookingError(503, "Online payments are not configured");
        }
        lock = await acquireLock(`booking:provider:${providerId}:${date}`, 15000, { waitMs: 3000 });
        const afterAdmission = await findReplay(db);
        if (afterAdmission) return sendReplay(afterAdmission);
        if (!lock.acquired) throw new BookingError(409, "Provider is being reserved. Please retry this booking attempt.");
        const booking = { ...value, provider_id: providerId, date, start_time: value.start_time.slice(0,5) };
        const selected = await require("../services/bookingSchedule").validateSchedule(db, booking);
        const amount = amountInPaise(selected.price);
        const arrivalCode = generateOtp();
        let completionCode;
        do { completionCode = generateOtp(); } while (completionCode === arrivalCode);
        let orderId = null;
        let requiresCheck = false;
        if (rawKey || method === "online") {
            ({ orderId, requiresCheck } = await paymentService.initializeOrder({ bookingId, userId: req.user.id, requestHash, amount,
                createOrder: method === "online" ? (options) => razorpayOrderBreaker.fire(options) : null }));
        }

        // Check out connection from pool only when ready to execute transaction
        client = await db.connect();
        await client.query("BEGIN");
        const { lockSchedule } = require("../utils/bookingLifecycle");
        await lockSchedule(client, providerId, date);
        const underLock = await findReplay(client);
        if (underLock) {
            await client.query("COMMIT");
            return sendReplay(underLock);
        }
        // Re-verify schedule under the advisory lock to eliminate any race window during the payment order creation
        await require("../services/bookingSchedule").validateSchedule(client, booking);
        const result = await client.query(`INSERT INTO bookings (booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,address,price,payment_method,payment_status,razorpay_order_id,otp,completion_otp,latitude,longitude,hold_expires_at,search_radius_km,request_hash,customer_note)
            VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,'pending',$11,$12,$13,$14,$15,CASE WHEN $10::varchar='online' THEN clock_timestamp()+INTERVAL '5 minutes' ELSE NULL END,$16,$17,$18)
            ON CONFLICT (booking_id) DO NOTHING RETURNING *`,
            [bookingId,providerId,req.user.id,selected.service_id,date,booking.start_time,booking.end_time,value.address,amount/100,method,orderId,arrivalCode,completionCode,value.latitude,value.longitude,value.radius,requestHash,note]);
        if (!result.rows.length) {
            await client.query("ROLLBACK");
            const committed = await findReplay(client);
            if (committed) return sendReplay(committed);
            throw new BookingError(409, "Booking attempt already exists");
        }

        await financialLedger.ensureBookingSnapshot(client, result.rows[0], { grossPaise: BigInt(amount) });

        const createdNotifications = [];
        if (method !== "online") {
            // A failed insert aborts the whole transaction, and its COMMIT then quietly rolls
            // back. Let the failure surface, or the customer is told about a booking that isn't there.
            for (const [userId, title, message] of [
                [providerId, "New booking request", "A customer has requested a service."],
                [req.user.id, "Booking placed", "Your booking request was placed."],
            ]) {
                if (typeof eventQueue.publish === "function") {
                    await eventQueue.publish("SEND_NOTIFICATION", { userId, title, message, type: "booking_created", notifData: { booking_id: bookingId } }, { client });
                } else {
                    createdNotifications.push(await sendNotification({ userId, title, message, type: "booking_created", data: { booking_id: bookingId } }, client, { throwOnError: true }));
                }
            }
        }
        await client.query("COMMIT");
        client.release();
        client = null;

        // Emit WebSocket events strictly AFTER successful commit to prevent phantom alerts on rollback
        for (const notif of createdNotifications) {
            if (typeof emitNotification === "function") {
                emitNotification(notif);
            }
        }

        const created = serializeBooking(result.rows[0], req.user);
        if (requiresCheck) delete created.razorpay_order_id;
        return res.status(201).json({ booking: created, razorpay_order: requiresCheck ? null : orderId });
    } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        if (rawKey && !res.headersSent) {
            try {
                const committed = await findReplay(client || db);
                if (committed) return sendReplay(committed);
            }
            catch (replayError) { if (replayError.status) return respondError(res, replayError); }
        }
        return respondError(res, error);
    } finally {
        if (client) client.release();
        if (lock?.acquired) await releaseLock(lock.key, lock.token);
    }
}

// Five wrong codes pause the booking for 15 minutes, doubling each time up to a day.
const CODE_ATTEMPTS = 5;
async function recordWrongCode(client, booking) {
    const attempts = Number(booking.otp_failed_attempts || 0) + 1;
    const lockMinutes = attempts % CODE_ATTEMPTS ? 0 : Math.min(15 * 2 ** (attempts / CODE_ATTEMPTS - 1), 1440);
    await client.query(`UPDATE bookings SET otp_failed_attempts=$2,
        otp_locked_until=CASE WHEN $3::int > 0 THEN clock_timestamp() + $3::int * INTERVAL '1 minute' END WHERE booking_id=$1`,
        [booking.booking_id, attempts, lockMinutes]);
    if (lockMinutes) return { status: 429, message: `Too many wrong codes. Try again in ${lockMinutes} minutes, or ask the customer for a new code.` };
    const left = CODE_ATTEMPTS - (attempts % CODE_ATTEMPTS);
    return { status: 400, message: `That code doesn't match. ${left} ${left === 1 ? "try" : "tries"} left.` };
}

async function updateBookingStatus(req, res) {
    const { status, otp_provided } = req.body;
    const reason = req.body.cancellation_reason;
    const seen = req.body.seen_date && req.body.seen_start_time
        ? { date: String(req.body.seen_date).slice(0, 10), start_time: String(req.body.seen_start_time).slice(0, 5) } : null;
    if (status === "cancelled" && req.user.role === "provider" && reason !== undefined &&
        (typeof reason !== "string" || reason.length > 300)) {
        return res.status(400).json({ message: "Cancellation reason must be 300 characters or fewer." });
    }
    if (status === "cancelled") {
        try {
            const snapshot = await readCheckout(req.params.booking_id);
            assertTransition(snapshot, req.user, status);
            if (snapshot.payment_method === "online" && !snapshot.razorpay_payment_id) {
                return releaseUnpaidBooking(req, res, snapshot);
            }
        } catch (error) { return respondError(res, error); }
    }
    let client = await db.connect();
    try {
        await client.query("BEGIN");
        const booking = await lockBooking(client, req.params.booking_id);
        assertTransition(booking, req.user, status);
        // The customer can move a request while the provider is reading it. Accepting must mean
        // the time they saw, not one that changed a second ago.
        if (["confirmed", "booked"].includes(status) && seen && (seen.date !== booking.date_string || seen.start_time !== booking.start_time.slice(0, 5))) {
            throw new BookingError(409, "The customer just changed the time. Check the new time before accepting.");
        }
        const clock = await client.query("SELECT ($1::date + $2::time) AT TIME ZONE 'Asia/Kolkata' AS starts_at", [booking.date_string, booking.start_time]);
        const startsAt = new Date(clock.rows[0].starts_at).getTime();
        const hoursUntil = (startsAt - Date.now()) / 3600000;
        let refundPercentage = 0;
        if (status === "no_show") {
            if (Date.now() < startsAt + 20 * 60000) throw new BookingError(409, "Wait 20 minutes after service start to report no-show");
            if (req.user.role === "customer") refundPercentage = 100;
        }
        if (status === "cancelled") {
            if (req.user.role === "provider" && booking.status !== "pending" && hoursUntil < 2) throw new BookingError(409, "Too late to cancel; contact support");
            refundPercentage = req.user.role === "customer" && booking.status !== "pending" && hoursUntil < 2 ? 80 : 100;
        }
        if (["in_progress", "completed"].includes(status)) {
            if (status === "in_progress" && Date.now() < startsAt - 15 * 60000) throw new BookingError(409, "Service cannot start more than 15 minutes early");
            const expected = status === "completed" ? booking.completion_otp : booking.otp;
            const supplied = String(otp_provided || req.body.otp || req.body.completion_otp || "").trim();
            if (!/^\d{4}$/.test(supplied) || !expected) throw new BookingError(400, "Invalid service verification code");
            const lockedFor = new Date(booking.otp_locked_until || 0).getTime() - Date.now();
            if (lockedFor > 0) throw new BookingError(429, `Too many wrong codes. Try again in ${Math.ceil(lockedFor / 60000)} minutes, or ask the customer for a new code.`);
            if (supplied !== expected) {
                // Commit the count: rolling it back with the failed request would allow endless guesses.
                const { message, status: code } = await recordWrongCode(client, booking);
                await client.query("COMMIT");
                throw new BookingError(code, message);
            }
            if (booking.otp_failed_attempts > 0) await client.query("UPDATE bookings SET otp_failed_attempts=0, otp_locked_until=NULL WHERE booking_id=$1", [booking.booking_id]);
        }
        let paymentStatus = booking.payment_status;
        if (refundPercentage > 0 && booking.payment_method === "online" && booking.payment_status === "paid") {
            const refundPaise = Number((BigInt(amountInPaise(booking.price)) * BigInt(refundPercentage) + 50n) / 100n);
            await paymentService.requestRefund(client, booking, refundPaise, "cancellation");
            paymentStatus = "refund_pending";
        } else if (status === "completed" && booking.payment_method === "cod") paymentStatus = "paid";
        const updated = await client.query("UPDATE bookings SET status=$1,payment_status=$2,action_by=$3,updated_at=NOW() WHERE booking_id=$4 RETURNING *", [status,paymentStatus,req.user.role,booking.booking_id]);
        if (status === "completed") {
            await financialLedger.recordBookingCompletion(client, updated.rows[0]);
        }
        const offerReplacement = status === "cancelled" && req.user.role === "provider" &&
            (booking.status === "confirmed" || booking.status === "booked" ||
                (booking.status === "pending" && booking.replaces_booking_id));
        if (offerReplacement) {
            const cancellationReason = reason?.trim() || (booking.status === "pending"
                ? "The provider declined the replacement request."
                : "The provider could no longer make the appointment.");
            await client.query("UPDATE bookings SET replacement_offered=true,cancellation_reason=$2 WHERE booking_id=$1",
                [booking.booking_id, cancellationReason]);
            Object.assign(updated.rows[0], { replacement_offered: true, cancellation_reason: cancellationReason });
        }
        await queueStatusEmails(client, booking, status, paymentStatus);
        const recipient = req.user.id === booking.user_id ? booking.provider_id : booking.user_id;
        const message = offerReplacement
            ? "Your provider cancelled. Open Recovery & Refunds in My Bookings to find a replacement."
            : `Booking status: ${status}.${paymentStatus === "refund_pending" ? " Refund awaits gateway confirmation." : ""}`;
        if (typeof eventQueue.publish === "function") {
            await eventQueue.publish("SEND_NOTIFICATION", {
                userId: recipient,
                title: "Booking updated",
                message,
                type: "booking_status",
                notifData: { booking_id: booking.booking_id, status, payment_status: paymentStatus },
            }, { client });
        }
        await client.query("COMMIT");
        client.release(); client = null;
        bookingsTotal.inc({ status });
        if (typeof eventQueue.publish !== "function") {
            await sendNotification({ userId: recipient, title: "Booking updated", message, type: "booking_status", data: { booking_id: booking.booking_id, status, payment_status: paymentStatus } }).catch((error) => console.error("Status notification failed:", error.message));
        }
        return res.json({ message: "Booking updated", booking: serializeBooking(updated.rows[0], req.user) });
    } catch (error) { if (client) await client.query("ROLLBACK").catch(() => {}); return respondError(res, error); }
    finally { if (client) client.release(); }
}

async function getProviderHistory(req, res) {
	const { page, limit, offset } = readPage(req.query, { size: 8 });
	const providerId = req.user.id;

	const type = req.query.type || "upcoming";
	const search = String(req.query.search || "").trim();
	const dateFilter = req.query.date_filter || "All Time";
	const minPrice = Math.max(0, Number(req.query.min_price) || 0);
	const customerFilter = String(req.query.customer_filter || "").trim();

	try {
		const queryParams = [providerId];
		let paramCounter = 1;

		let whereClause = `WHERE b.provider_id = $${paramCounter}`;
		paramCounter++;

		if (type === "upcoming") {
			whereClause +=
				" AND (b.status IN ('booked', 'confirmed', 'in_progress') OR (b.status = 'pending' AND (b.payment_method = 'cod' OR b.payment_status = 'paid')))";
		} else {
			whereClause +=
				" AND b.status IN ('completed', 'cancelled', 'no_show', 'expired')";
		}

		if (search) {
			queryParams.push(contains(search));
			whereClause += ` AND (
                s.name ILIKE $${paramCounter} OR
                u.name ILIKE $${paramCounter} OR
                b.booking_id::text ILIKE $${paramCounter}
            )`;
			paramCounter++;
		}

		if (customerFilter) {
			queryParams.push(contains(customerFilter));
			whereClause += ` AND u.name ILIKE $${paramCounter}`;
			paramCounter++;
		}

		if (minPrice) {
			queryParams.push(minPrice);
			whereClause += ` AND b.price >= $${paramCounter}`;
			paramCounter++;
		}

		if (dateFilter === "This Month") {
			whereClause += ` AND date_trunc('month', b.date) = date_trunc('month', CURRENT_DATE)`;
		} else if (dateFilter === "Last 3 Months") {
			whereClause += ` AND b.date >= (CURRENT_DATE - INTERVAL '3 months')`;
		}

		const countQuery = `
            SELECT COUNT(*)
            FROM bookings b
            LEFT JOIN users u ON b.user_id = u.id
            LEFT JOIN services s ON s.id = b.service_id
            ${whereClause}`;

		const dataQuery = `
            SELECT b.*, u.name AS customer_name, u.email AS customer_email, s.name AS service_name
            FROM bookings b
            LEFT JOIN users u ON b.user_id = u.id
            LEFT JOIN services s ON s.id = b.service_id
            ${whereClause}
            ORDER BY b.date ${type === "upcoming" ? "ASC, b.start_time ASC" : "DESC, b.start_time DESC"}
            LIMIT $${paramCounter} OFFSET $${paramCounter + 1};`;

		const [dataResult, countResult] = await Promise.all([
			db.query(dataQuery, [...queryParams, limit, offset]),
			db.query(countQuery, queryParams),
		]);

		const totalRows = parseInt(countResult.rows[0]?.count || 0);
		const totalPages = Math.ceil(totalRows / limit) || 1;

		const sanitizedRows = dataResult.rows.map((row) => {
			return serializeBooking(row, req.user);
		});

		res.json({
			meta: {
				current_page: page,
				items_per_page: limit,
				total_items: totalRows,
				total_pages: totalPages,
				has_next_page: page < totalPages,
			},
			data: sanitizedRows,
		});
	} catch (err) {
		console.error("Provider Pagination Error:", err);
		res
			.status(500)
			.json({ message: "Error fetching provider database history" });
	}
}

async function getRecentProviderBookings(req, res) {
	const providerId = req.user.id;
	try {
		const result = await db.query(
			`SELECT
                b.booking_id, b.date, b.status, b.price, b.start_time,
                u.name AS customer_name,
                s.name AS service_name
             FROM bookings b
             JOIN users u ON b.user_id = u.id
             LEFT JOIN services s ON b.service_id = s.id
             WHERE b.provider_id = $1
               AND (b.payment_method = 'cod' OR b.payment_status = 'paid')
             ORDER BY b.date DESC, b.start_time DESC
             LIMIT 5`,
			[providerId],
		);

		res.json(result.rows);
	} catch (err) {
		console.error("Failed to load recent activity:", err);
		res.status(500).json({ error: "Server error fetching activity" });
	}
}

async function getUpcomingBookings(req, res) {
	try {
		const q = `
            SELECT b.*, s.name AS service_name, pu.name AS provider_name, pu.phone as provider_phone
            FROM bookings b
            LEFT JOIN services s ON s.id = b.service_id
            LEFT JOIN users pu ON pu.id = b.provider_id
            WHERE b.user_id = $1 AND ${upcomingPredicate}
              AND (b.payment_method = 'cod' OR b.payment_status = 'paid')
            ORDER BY b.date ASC, b.start_time ASC LIMIT 200
        `;
		const result = await db.query(q, [req.user.id]);
		res.json(result.rows.map((booking) => serializeBooking(booking, req.user)));
	} catch (err) {
		console.error("Error fetching upcoming bookings:", err);
		res.status(500).json({ message: "Error fetching upcoming bookings" });
	}
}

async function queueStatusEmails(client, booking, status, paymentStatus) {
        const contacts = await client.query("SELECT email FROM users WHERE id IN ($1,$2)", [booking.user_id,booking.provider_id]);
        for (const contact of contacts.rows) await eventQueue.publish("SEND_EMAIL", {
            email: contact.email, subject: `TaskGenie booking ${status}`,
            message: `Booking ${booking.booking_id} is now ${status}. Payment status: ${paymentStatus}. Refunds are complete only after gateway confirmation.`,
        }, { client });
}

async function verifyPayment(req, res) {
    try {
        const result = await paymentService.verify(req.body, req.user);
        return res.json({ success: true, booking: serializeBooking(result.booking, req.user), already_paid: result.duplicate, refund_pending: result.late || ["expired", "cancelled"].includes(result.booking.status) || result.booking.payment_status.startsWith("refund") });
    } catch (error) { return respondError(res, error); }
}

async function restorePaymentStatusFromRefunds(client, booking) {
    if (!booking.razorpay_payment_id) return "paid";
    const totals = await client.query(
        `SELECT COALESCE(SUM(amount_paise) FILTER (WHERE state='processed'), 0) AS processed,
                COUNT(*) FILTER (WHERE state<>'processed') AS outstanding,
                COUNT(*) FILTER (WHERE state='failed') AS failures
         FROM booking_refunds WHERE booking_id=$1 AND payment_id=$2`,
        [booking.booking_id, booking.razorpay_payment_id],
    );
    const total = Number(totals.rows[0]?.processed || 0);
    const pricePaise = amountInPaise(booking.price);
    if (total >= pricePaise) return "refunded";
    if (Number(totals.rows[0]?.outstanding || 0) > 0) {
        return Number(totals.rows[0]?.failures || 0) > 0 ? "refund_failed" : "refund_pending";
    }
    return total > 0 ? "partially_refunded" : "paid";
}

async function processDisputeWebhook({ event, dispute, paymentId, orderId, eventKey, eventAt, payloadHash }) {
    if (!paymentId) return { status: "ok" };
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const lookup = await client.query(
            "SELECT booking_id FROM bookings WHERE razorpay_payment_id = $1 OR ($2 <> '' AND razorpay_order_id = $2)",
            [paymentId, orderId || ""],
        );
        if (!lookup.rows.length) {
            await client.query(
                `INSERT INTO payment_webhook_events (event_key, event_type, payment_id, dispute_id, payload_hash, outcome)
                 VALUES ($1, $2, $3, $4, $5, 'booking_not_found')
                 ON CONFLICT (event_key) DO NOTHING`,
                [eventKey, event, paymentId, dispute?.id || null, payloadHash],
            );
            await client.query("COMMIT");
            return { status: "ok" };
        }
        const booking = await lockBooking(client, lookup.rows[0].booking_id);
        const dedup = await client.query(
            `INSERT INTO payment_webhook_events (event_key, event_type, payment_id, dispute_id, payload_hash)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (event_key) DO NOTHING RETURNING event_key`,
            [eventKey, event, paymentId, dispute?.id || null, payloadHash],
        );
        if (!dedup.rows.length) {
            const prior = await client.query("SELECT payload_hash FROM payment_webhook_events WHERE event_key=$1", [eventKey]);
            if (prior.rows[0]?.payload_hash !== payloadHash) {
                throw new BookingError(409, "Conflicting webhook payload for event key");
            }
            await client.query("COMMIT");
            return { status: "ok", duplicate: true };
        }

        await financialLedger.lockProvider(client, booking.provider_id);

        const disputeId = dispute?.id || null;
        const disputeLike = disputeId ? `%${disputeId}%` : `%${paymentId}%`;
        const existingRes = disputeId
            ? await client.query(
                "SELECT * FROM disputes WHERE gateway_dispute_id = $1 OR (booking_id = $2 AND details LIKE $3) FOR UPDATE",
                [disputeId, booking.booking_id, disputeLike],
            )
            : await client.query(
                "SELECT * FROM disputes WHERE booking_id = $1 AND details LIKE $2 FOR UPDATE",
                [booking.booking_id, disputeLike],
            );
        const existing = existingRes.rows[0] || null;
        const detailsJson = JSON.stringify({
            gateway_dispute_id: disputeId,
            payment_id: paymentId,
            amount: dispute?.amount,
            currency: dispute?.currency,
            status: dispute?.status,
        });

        if (event === "payment.dispute.created") {
            const alreadyTerminal = existing && (
                ["resolved", "rejected"].includes(existing.status) ||
                ["won", "lost"].includes(existing.gateway_dispute_status)
            );
            const staleByTimestamp = existing?.gateway_event_at != null && eventAt != null && Number(existing.gateway_event_at) > eventAt;
            if (alreadyTerminal || staleByTimestamp) {
                await client.query(
                    "UPDATE payment_webhook_events SET outcome='ignored_out_of_order' WHERE event_key=$1",
                    [eventKey],
                );
            } else {
                let savedDispute = existing;
                if (existing) {
                    const updatedDispute = await client.query(
                        `UPDATE disputes SET gateway_dispute_id = COALESCE(gateway_dispute_id, $1),
                            gateway_dispute_status = COALESCE(gateway_dispute_status, 'created'),
                            gateway_event_at = GREATEST(COALESCE(gateway_event_at, 0), COALESCE($2, 0))
                         WHERE id = $3 RETURNING *`,
                        [disputeId, eventAt, existing.id],
                    );
                    savedDispute = updatedDispute.rows[0];
                } else {
                    const insertedDispute = await client.query(
                        `INSERT INTO disputes (booking_id, raised_by, provider_id, reason, details, status, gateway_dispute_id, gateway_dispute_status, gateway_event_at)
                         VALUES ($1, $2, $3, $4, $5, 'reviewing', $6, 'created', $7) RETURNING *`,
                        [
                            booking.booking_id,
                            booking.user_id,
                            booking.provider_id,
                            `Gateway Chargeback: ${dispute?.reason_code || "disputed"}`,
                            detailsJson,
                            disputeId,
                            eventAt,
                        ],
                    );
                    savedDispute = insertedDispute.rows[0];
                }
                if (!["refunded", "chargeback_lost"].includes(booking.payment_status)) {
                    await client.query(
                        "UPDATE bookings SET payment_status = 'disputed', updated_at = NOW() WHERE booking_id = $1",
                        [booking.booking_id],
                    );
                }
                await financialLedger.recordDisputeCreated(client, booking, { ...savedDispute, amount: dispute?.amount });
            }
        } else if (event === "payment.dispute.won") {
            if (existing && (existing.status === "resolved" || existing.gateway_dispute_status === "lost")) {
                await client.query(
                    "UPDATE payment_webhook_events SET outcome='ignored_out_of_order' WHERE event_key=$1",
                    [eventKey],
                );
            } else {
                let savedDispute = existing;
                if (existing) {
                    const updatedDispute = await client.query(
                        `UPDATE disputes SET status = 'rejected',
                            gateway_dispute_id = COALESCE(gateway_dispute_id, $1),
                            gateway_dispute_status = 'won',
                            gateway_event_at = GREATEST(COALESCE(gateway_event_at, 0), COALESCE($2, 0)),
                            resolution_notes = 'Gateway dispute won. Bank released funds.',
                            updated_at = NOW(), resolved_at = COALESCE(resolved_at, NOW())
                         WHERE id = $3 RETURNING *`,
                        [disputeId, eventAt, existing.id],
                    );
                    savedDispute = updatedDispute.rows[0];
                } else {
                    const insertedDispute = await client.query(
                        `INSERT INTO disputes (booking_id, raised_by, provider_id, reason, details, status, resolution_notes, resolved_at, gateway_dispute_id, gateway_dispute_status, gateway_event_at)
                         VALUES ($1, $2, $3, $4, $5, 'rejected', 'Gateway dispute won. Bank released funds.', NOW(), $6, 'won', $7) RETURNING *`,
                        [
                            booking.booking_id,
                            booking.user_id,
                            booking.provider_id,
                            `Gateway Chargeback: ${dispute?.reason_code || "disputed"}`,
                            detailsJson,
                            disputeId,
                            eventAt,
                        ],
                    );
                    savedDispute = insertedDispute.rows[0];
                }
                const otherOpen = await client.query(
                    "SELECT 1 FROM disputes WHERE booking_id = $1 AND status IN ('opened', 'reviewing') LIMIT 1",
                    [booking.booking_id],
                );
                let restoredStatus = booking.payment_status;
                if (!otherOpen.rows.length && booking.payment_status === "disputed") {
                    restoredStatus = await restorePaymentStatusFromRefunds(client, booking);
                    await client.query(
                        "UPDATE bookings SET payment_status = $2, updated_at = NOW() WHERE booking_id = $1",
                        [booking.booking_id, restoredStatus],
                    );
                }
                await financialLedger.recordDisputeWon(client, { ...booking, payment_status: restoredStatus }, { ...savedDispute, amount: dispute?.amount });
            }
        } else if (event === "payment.dispute.lost") {
            const refundPaise = financialLedger.parsePgBigInt(Math.trunc(Number(dispute?.amount || 0)));
            const refundAmount = financialLedger.paiseToRupees(refundPaise);
            let savedDispute = existing;
            if (existing) {
                const updatedDispute = await client.query(
                    `UPDATE disputes SET status = 'resolved',
                        refund_amount = $1,
                        gateway_dispute_id = COALESCE(gateway_dispute_id, $2),
                        gateway_dispute_status = 'lost',
                        gateway_event_at = GREATEST(COALESCE(gateway_event_at, 0), COALESCE($3, 0)),
                        resolution_notes = 'Gateway dispute lost. Funds debited by issuing bank.',
                        updated_at = NOW(), resolved_at = COALESCE(resolved_at, NOW())
                     WHERE id = $4 RETURNING *`,
                    [refundAmount, disputeId, eventAt, existing.id],
                );
                savedDispute = updatedDispute.rows[0];
            } else {
                const insertedDispute = await client.query(
                    `INSERT INTO disputes (booking_id, raised_by, provider_id, reason, details, status, refund_amount, resolution_notes, resolved_at, gateway_dispute_id, gateway_dispute_status, gateway_event_at)
                     VALUES ($1, $2, $3, $4, $5, 'resolved', $6, 'Gateway dispute lost. Funds debited by issuing bank.', NOW(), $7, 'lost', $8) RETURNING *`,
                    [
                        booking.booking_id,
                        booking.user_id,
                        booking.provider_id,
                        `Gateway Chargeback: ${dispute?.reason_code || "disputed"}`,
                        detailsJson,
                        refundAmount,
                        disputeId,
                        eventAt,
                    ],
                );
                savedDispute = insertedDispute.rows[0];
            }
            await client.query(
                "UPDATE bookings SET payment_status = 'chargeback_lost', updated_at = NOW() WHERE booking_id = $1",
                [booking.booking_id],
            );
            await financialLedger.recordDisputeLost(client, { ...booking, payment_status: "chargeback_lost" }, { ...savedDispute, amount: dispute?.amount });
        }

        await client.query("COMMIT");
        return { status: "ok" };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function handleRazorpayWebhook(req, res) {
    if (!req.rawBody || !verifyHmac(process.env.RAZORPAY_WEBHOOK_SECRET, req.rawBody, req.headers["x-razorpay-signature"])) return res.status(400).json({ message: "Invalid webhook signature" });
    try {
        const event = req.body?.event;
        const payload = req.body?.payload;
        const payloadHash = crypto.createHash("sha256").update(req.rawBody).digest("hex");
        const headerEventId = req.headers?.["x-razorpay-event-id"];
        const eventKey = headerEventId ? `rzp:${String(headerEventId).trim()}` : null;

        if (eventKey && !String(event || "").startsWith("payment.dispute.")) {
            const seen = await db.query("SELECT payload_hash FROM payment_webhook_events WHERE event_key=$1", [eventKey]);
            if (seen.rows.length) {
                if (seen.rows[0].payload_hash !== payloadHash) {
                    throw new BookingError(409, "Conflicting webhook payload for event key");
                }
                return res.json({ status: "ok", duplicate: true });
            }
        }

        if (["order.paid", "payment.captured"].includes(event)) {
            const id = payload?.payment?.entity?.id;
            if (!id) throw new BookingError(400, "Missing payment ID");
            const payment = await razorpay.payments.fetch(id);
            let outcome = "processed";
            try { await paymentService.finalize(payment.order_id, payment); }
            catch (error) {
                // Not one of our bookings (a payment link, or another environment on the same
                // account). Record it and accept it: Razorpay retries errors for a day, then
                // switches the webhook off for every booking.
                if (error.status !== 404) throw error;
                outcome = "booking_not_found";
                console.warn(JSON.stringify({ event: "payment_webhook_unmatched", type: event }));
            }
            if (eventKey) {
                await db.query(
                    `INSERT INTO payment_webhook_events (event_key, event_type, payment_id, payload_hash, outcome)
                     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_key) DO NOTHING`,
                    [eventKey, event, id, payloadHash, outcome],
                );
            }
        } else if (["refund.created", "refund.processed", "refund.failed"].includes(event)) {
            const refund = payload?.refund?.entity;
            const intents = await db.query("SELECT id FROM booking_refunds WHERE gateway_refund_id=$1 OR id::text=$2", [refund?.id, refund?.receipt || ""]);
            for (const intent of intents.rows) await paymentService.reconcileRefund(intent.id);
            if (eventKey) {
                await db.query(
                    `INSERT INTO payment_webhook_events (event_key, event_type, payment_id, payload_hash)
                     VALUES ($1, $2, $3, $4) ON CONFLICT (event_key) DO NOTHING`,
                    [eventKey, event, refund?.payment_id || null, payloadHash],
                );
            }
        } else if (["payment.dispute.created", "payment.dispute.won", "payment.dispute.lost"].includes(event)) {
            const dispute = payload?.dispute?.entity;
            const paymentId = dispute?.payment_id || payload?.payment?.entity?.id;
            const orderId = payload?.payment?.entity?.order_id || "";
            const eventAt = Number.isSafeInteger(req.body?.created_at) ? req.body.created_at : (Number.isSafeInteger(dispute?.created_at) ? dispute.created_at : null);
            const disputeEventKey = eventKey || `dispute:${event}:${dispute?.id || paymentId || payloadHash}:${eventAt ?? payloadHash}`;
            const outcome = await processDisputeWebhook({
                event,
                dispute,
                paymentId,
                orderId,
                eventKey: disputeEventKey,
                eventAt,
                payloadHash,
            });
            return res.json(outcome);
        }
        // A failed payment attempt does not release an unexpired hold or overwrite capture.
        return res.json({ status: "ok" });
    } catch (error) { return respondError(res, error); }
}

async function updateBookingAddress(req, res) {
    const { address, latitude, longitude } = req.body;
    if (typeof address !== "string" || !address.trim() || address.length > 1000 || typeof latitude !== "number" || typeof longitude !== "number" || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return res.status(400).json({ message: "Address and valid coordinates required to verify travel availability" });
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const booking = await lockBooking(client, req.params.booking_id);
        if (booking.user_id !== req.user.id) throw new BookingError(403, "Access denied");
        const locationRepair = req.body.confirm_location === true && !require("../utils/location").validCoordinates(booking.latitude, booking.longitude) && address.trim() === String(booking.address ?? "").trim();
        if (!["pending", "booked", "confirmed"].includes(booking.status) || (!locationRepair && Date.now() - new Date(booking.created_at).getTime() > TIME_LIMIT_MINUTES * 60000)) throw new BookingError(409, "Address edit window has closed. A missing location can still be confirmed for the unchanged address.");
        if (locationRepair) {
            const future = await client.query("SELECT ($1::date + $2::time) AT TIME ZONE 'Asia/Kolkata' > clock_timestamp() AS valid", [booking.date_string, booking.start_time]);
            if (!future.rows[0].valid) throw new BookingError(409, "Past service locations cannot be changed");
        }
        await require("../services/bookingSchedule").validateLocationChange(client, { ...booking, date: booking.date_string, latitude, longitude });
        await client.query("UPDATE bookings SET address=$1,latitude=$2,longitude=$3,updated_at=NOW() WHERE booking_id=$4", [address.trim(),latitude,longitude,booking.booking_id]);
        await client.query("COMMIT");
        return res.json({ address: address.trim(), message: "Address and travel availability updated" });
    } catch (error) { await client.query("ROLLBACK").catch(() => {}); return respondError(res, error); }
    finally { client.release(); }
}

async function getUserHistory(req, res) {
	const { page, limit, offset } = readPage(req.query, { size: 10 });
	const userId = req.user.id;

	const type = req.query.type || "upcoming";
	const search = String(req.query.search || "").trim();
	const dateFilter = req.query.date_filter || "All Time";
	const minPrice = Math.max(0, Number(req.query.min_price) || 0);
	const serviceFilter = String(req.query.service_filter || "").trim();

	try {

		const queryParams = [userId];
		let paramCounter = 1;

		let whereClause = `WHERE b.user_id=$${paramCounter}`;
		paramCounter++;

		if (type === "upcoming") {
			whereClause +=
				" AND (b.status IN ('booked','confirmed','in_progress') OR (b.status = 'pending' AND (b.payment_method = 'cod' OR b.payment_status = 'paid')))";
		} else {
			whereClause +=
				" AND b.status IN ('completed','cancelled','no_show','expired')";
		}

		if (search) {
			queryParams.push(contains(search));
			whereClause += `
            AND (
                s.name ILIKE $${paramCounter} OR
                pu.name ILIKE $${paramCounter} OR
                b.booking_id::text ILIKE $${paramCounter}
            )`;
			paramCounter++;
		}

		if (serviceFilter) {
			queryParams.push(contains(serviceFilter));
			whereClause += ` AND s.name ILIKE $${paramCounter}`;
			paramCounter++;
		}

		if (minPrice) {
			queryParams.push(minPrice);
			whereClause += ` AND b.price >= $${paramCounter}`;
			paramCounter++;
		}

		if (dateFilter === "This Month") {
			whereClause += ` AND date_trunc('month', b.date) = date_trunc('month', CURRENT_DATE)`;
		} else if (dateFilter === "Last 3 Months") {
			whereClause += ` AND b.date >= (CURRENT_DATE - INTERVAL '3 months')`;
		}

		const countQuery = `
            SELECT COUNT(*)
            FROM bookings b
            LEFT JOIN users pu ON pu.id=b.provider_id
            LEFT JOIN services s ON s.id=b.service_id
            ${whereClause}`;

		const dataQuery = `
            SELECT b.booking_id, b.service_id, b.date, b.status, b.price, b.start_time, b.end_time, b.address, b.payment_status, b.payment_method,
                   b.replacement_offered, b.customer_note, b.reschedule_count,
                   COALESCE(b.completion_otp, b.otp) AS completion_otp, b.otp,
                   pu.id AS provider_id,
                   pu.custom_id AS custom_id,
                   pu.name AS provider_name,
                   pu.email AS provider_email,
                   pu.phone AS provider_phone,
                   s.name AS service_name
            FROM bookings b
            LEFT JOIN users pu ON pu.id=b.provider_id
            LEFT JOIN services s ON s.id=b.service_id
            ${whereClause}
            ${
				type === "upcoming"
					? "ORDER BY b.date ASC, b.start_time ASC"
					: "ORDER BY b.date DESC, b.start_time DESC"
			}
            LIMIT $${paramCounter} OFFSET $${paramCounter + 1};`;

		const dataParams = [...queryParams, limit, offset];

		const [dataResult, countResult] = await Promise.all([
			db.query(dataQuery, dataParams),
			db.query(countQuery, queryParams),
		]);

		const totalRows = parseInt(countResult.rows[0]?.count || 0);
		const totalPages = Math.ceil(totalRows / limit) || 1;

		res.json({
			meta: {
				current_page: page,
				items_per_page: limit,
				total_items: totalRows,
				total_pages: totalPages,
				has_next_page: page < totalPages,
			},
			data: dataResult.rows,
		});
	} catch (err) {
		console.error("Pagination Error:", err);
		if (!res.headersSent) {
			res.status(500).json({ message: "Error fetching history" });
		}
	}
}

async function getBookingTimeline(req, res) {
	const { booking_id } = req.params;
	if (!UUID_REGEX.test(booking_id)) return res.status(404).json({ message: "Booking not found" });
	try {
		const { rows: [booking] } = await db.query("SELECT user_id, provider_id FROM bookings WHERE booking_id = $1", [booking_id]);
		// The same answer for a missing booking and someone else's: don't confirm which IDs exist.
		if (!booking || (req.user.role !== "admin" && ![booking.user_id, booking.provider_id].includes(req.user.id))) {
			return res.status(404).json({ message: "Booking not found" });
		}
		const { rows } = await db.query(
			"SELECT kind, from_value, to_value, actor, created_at FROM booking_events WHERE booking_id = $1 ORDER BY id",
			[booking_id],
		);
		return res.json({ events: rows });
	} catch (error) { return respondError(res, error); }
}

async function regenerateCompletionOtp(req, res) {
	const { booking_id } = req.params;
	const userId = req.user.id;
	const userRole = req.user.role;

	if (userRole !== "customer") {
		return res
			.status(403)
			.json({ message: "Only customers can regenerate their completion OTP." });
	}

	try {
		const checkQ = `SELECT booking_id, user_id, status FROM bookings WHERE booking_id = $1`;
		const bookingRes = await db.query(checkQ, [booking_id]);

		if (bookingRes.rows.length === 0) {
			return res.status(404).json({ message: "Booking not found." });
		}

		const booking = bookingRes.rows[0];
		if (booking.user_id !== userId) {
			return res
				.status(403)
				.json({ message: "Unauthorized access to this booking." });
		}

		const activeStatuses = ["booked", "confirmed", "in_progress"];
		if (!activeStatuses.includes(booking.status)) {
			return res.status(400).json({
				message: `Cannot regenerate completion OTP for a booking with status '${booking.status}'.`,
			});
		}

		const newOtp = generateOtp();

		const updateQ = `
			UPDATE bookings
			SET completion_otp = $1, otp_failed_attempts = 0, otp_locked_until = NULL, updated_at = NOW()
			WHERE booking_id = $2 AND user_id = $3 AND status IN ('booked','confirmed','in_progress')
			RETURNING booking_id, completion_otp;
		`;
		const updateRes = await db.query(updateQ, [newOtp, booking_id, userId]);

		if (!updateRes.rows.length) return res.status(409).json({ message: "Booking state changed" });
		res.json({
			message: "New completion OTP generated successfully.",
			completion_otp: newOtp,
			booking: updateRes.rows[0],
		});
	} catch (err) {
		console.error("Error regenerating completion OTP:", err);
		res.status(500).json({
			message: "Failed to regenerate completion OTP.",
		});
	}
}

async function readCheckout(id) {
    if (!UUID_REGEX.test(id)) throw new BookingError(404, "Booking not found");
    const { rows } = await db.query("SELECT * FROM bookings WHERE booking_id=$1", [id]);
    if (!rows[0]) throw new BookingError(404, "Booking not found");
    return rows[0];
}

function paymentCheckPending(res) {
    return res.status(202).json({ success: false, can_pay: false, code: "PAYMENT_CHECK_PENDING",
        message: "We’re still checking your payment. Please do not pay again. Check again shortly." });
}

async function checkGateway(booking) {
    try {
        return await paymentService.inspectOrder(booking);
    } catch {
        console.warn(JSON.stringify({ event: "booking_gateway_check_failed" }));
        return { canRetry: false };
    }
}

function sameCheckout(left, right) {
    return left.razorpay_order_id === right.razorpay_order_id &&
        Number(new Date(left.hold_expires_at)) === Number(new Date(right.hold_expires_at));
}

function cancelUnpaidBooking(req, res) {
    return releaseUnpaidBooking(req, res);
}

async function releaseUnpaidBooking(req, res, authorizedSnapshot) {
    let client;
    try {
        const snapshot = authorizedSnapshot || await readCheckout(req.params.booking_id);
        if (!authorizedSnapshot && snapshot.user_id !== req.user.id) throw new BookingError(403, "Access denied");
        if (snapshot.payment_method !== "online" || snapshot.razorpay_payment_id) throw new BookingError(409, "Payment already processed; use cancellation instead");
        if (snapshot.status === "cancelled") return res.json({ success: true, booking: serializeBooking(snapshot, req.user) });
        if (!["pending", "expired"].includes(snapshot.status)) throw new BookingError(409, "Cannot release this booking");
        const gateway = await checkGateway(snapshot);
        client = await db.connect();
        await client.query("BEGIN");
        const booking = await lockBooking(client, req.params.booking_id);
        if (booking.user_id !== req.user.id) throw new BookingError(403, "Access denied");
        if (booking.payment_method !== "online" || booking.razorpay_payment_id) throw new BookingError(409, "Payment already processed; use cancellation instead");
        if (booking.status === "cancelled") {
            await client.query("COMMIT");
            return res.json({ success: true, booking: serializeBooking(booking, req.user) });
        }
        assertTransition(booking, authorizedSnapshot ? req.user : { role: "system", id: booking.user_id }, "cancelled");
        if (!gateway.canRetry || !sameCheckout(snapshot, booking)) {
            await client.query("ROLLBACK");
            return paymentCheckPending(res);
        }
        const result = await client.query("UPDATE bookings SET status='cancelled', action_by=$2, hold_expires_at=NOW(), updated_at=NOW() WHERE booking_id=$1 RETURNING *", [booking.booking_id, req.user.role]);
        if (authorizedSnapshot) await queueStatusEmails(client, booking, "cancelled", booking.payment_status);
        await client.query("COMMIT");
        return res.json({ success: true, message: "Slot released; payment intent retained for reconciliation", booking: serializeBooking(result.rows[0], req.user) });
    } catch (error) { if (client) await client.query("ROLLBACK").catch(() => {}); return respondError(res, error); }
    finally { client?.release(); }
}

async function getRecoveryItems(req, res) {
	try {
		const userId = req.user.id;
		const now = Date.now();

		// 1. Fetch interrupted checkouts (online bookings that are pending payment, recent within 7 days)
		const checkoutsQuery = `
			SELECT b.booking_id, b.service_id, b.provider_id, b.date, b.start_time, b.end_time,
			       b.price, b.address, b.status, b.payment_status, b.payment_method,
			       b.razorpay_order_id, b.hold_expires_at, b.created_at, b.updated_at,
			       b.latitude, b.longitude,
			       pu.name AS provider_name, pu.phone AS provider_phone, pu.custom_id AS provider_custom_id,
			       s.name AS service_name, s.slug AS service_slug
			FROM bookings b
			LEFT JOIN users pu ON pu.id = b.provider_id
			LEFT JOIN services s ON s.id = b.service_id
			WHERE b.user_id = $1
			  AND b.payment_method = 'online'
			  AND b.razorpay_payment_id IS NULL
			  AND b.status IN ('pending', 'expired')
			  AND b.created_at >= NOW() - INTERVAL '7 days'
			ORDER BY b.created_at DESC
		`;
		const checkoutsRes = await db.query(checkoutsQuery, [userId]);

		const interruptedCheckouts = checkoutsRes.rows.map((b) => {
			const holdExpires = b.hold_expires_at ? new Date(b.hold_expires_at).getTime() : 0;
			const isHoldActive = b.status === "pending" && holdExpires > now;
			const secondsRemaining = isHoldActive ? Math.max(0, Math.floor((holdExpires - now) / 1000)) : 0;

			return {
				booking_id: b.booking_id,
				service_id: b.service_id,
				service_name: b.service_name || "Home Service",
				service_slug: b.service_slug,
				provider_id: b.provider_id,
				provider_name: b.provider_name || "TaskGenie Provider",
				provider_phone: b.provider_phone,
				provider_custom_id: b.provider_custom_id,
				date: b.date,
				start_time: b.start_time,
				end_time: b.end_time,
				price: Number(b.price),
				address: b.address,
				status: b.status,
				payment_status: b.payment_status,
				hold_expires_at: b.hold_expires_at,
				is_hold_active: isHoldActive,
				seconds_remaining: secondsRemaining,
				created_at: b.created_at,
			};
		});

		// 2. Fetch all refunds from booking_refunds
		const refundsQuery = `
			SELECT br.id AS refund_id, br.booking_id, br.payment_id, br.amount_paise,
			       br.request_key, br.state, br.gateway_refund_id, br.last_error,
			       br.created_at, br.updated_at,
			       b.price AS booking_price, b.date AS booking_date, b.status AS booking_status,
			       b.payment_status, b.razorpay_payment_id,
			       pu.name AS provider_name,
			       s.name AS service_name
			FROM booking_refunds br
			JOIN bookings b ON br.booking_id = b.booking_id
			LEFT JOIN users pu ON pu.id = b.provider_id
			LEFT JOIN services s ON s.id = b.service_id
			WHERE b.user_id = $1
			ORDER BY br.created_at DESC
		`;
		const refundsRes = await db.query(refundsQuery, [userId]);

		// Also check if any bookings have payment_status indicating refund without a booking_refunds row
		const missingRefundsQuery = `
			SELECT b.booking_id, b.price, b.date AS booking_date, b.status AS booking_status,
			       b.payment_status, b.razorpay_payment_id, b.updated_at,
			       pu.name AS provider_name, s.name AS service_name
			FROM bookings b
			LEFT JOIN users pu ON pu.id = b.provider_id
			LEFT JOIN services s ON s.id = b.service_id
			WHERE b.user_id = $1
			  AND b.payment_status IN ('refund_pending', 'refund_failed', 'refunded', 'partially_refunded')
			  AND NOT EXISTS (SELECT 1 FROM booking_refunds br WHERE br.booking_id = b.booking_id)
		`;
		const missingRefundsRes = await db.query(missingRefundsQuery, [userId]);

		const refundItems = refundsRes.rows.map((r) => {
			const amountInr = Number(r.amount_paise) / 100;
			const isUncertain = r.state === "unknown" || (r.state === "submitting" && (now - new Date(r.updated_at).getTime() > 15 * 60 * 1000));
			const isFailed = r.state === "failed";
			const isPending = ["pending", "submitting", "processing"].includes(r.state) && !isUncertain;
			const isProcessed = r.state === "processed";

			let reasonLabel = "Booking refund";
			if (r.request_key === "late-payment") {
				reasonLabel = "Payment received after the slot could no longer be reserved";
			} else if (r.request_key?.startsWith("extra-payment:")) {
				reasonLabel = "Additional payment on the same order";
			} else if (r.request_key?.includes("cancel")) {
				reasonLabel = "Booking cancellation";
			} else if (r.request_key?.includes("dispute")) {
				reasonLabel = "Dispute resolution compensation";
			} else if (r.request_key) {
				reasonLabel = `Refund (${r.request_key})`;
			}

			let statusLabel = "Refund requested";
			if (isProcessed) statusLabel = "Refunded to source";
			else if (isFailed) statusLabel = "Refund failed";
			else if (isUncertain) statusLabel = "Under manual review";
			else if (r.state === "processing") statusLabel = "Processing at payment gateway";

			return {
				refund_id: r.refund_id,
				booking_id: r.booking_id,
				service_name: r.service_name || "Home Service",
				provider_name: r.provider_name || "TaskGenie Provider",
				booking_date: r.booking_date,
				booking_status: r.booking_status,
				payment_id: r.payment_id || r.razorpay_payment_id,
				gateway_refund_id: r.gateway_refund_id,
				amount_inr: amountInr,
				amount_paise: Number(r.amount_paise),
				state: r.state,
				request_key: r.request_key,
				reason_label: reasonLabel,
				status_label: statusLabel,
				last_error: r.last_error ? "This refund needs another status check or support review." : null,
				is_uncertain: isUncertain,
				is_failed: isFailed,
				is_pending: isPending,
				is_processed: isProcessed,
				can_reconcile: true,
				is_synthetic: false,
				is_amount_unknown: false,
				created_at: r.created_at,
				updated_at: r.updated_at,
			};
		});

		for (const mb of missingRefundsRes.rows) {
			const isFailed = mb.payment_status === "refund_failed";
			const isProcessed = false;
			const isPartial = mb.payment_status === "partially_refunded";

			// If partially refunded or no explicit refund intent row exists, the remaining refund amount is unknown
			const isAmountUnknown = true;
			const amountInr = isAmountUnknown ? null : Number(mb.price);
			const amountPaise = isAmountUnknown ? null : Math.round(Number(mb.price) * 100);

			let reasonLabel = "Booking payment adjustment";
			let statusLabel = isFailed ? "Refund failed" : isProcessed ? "Refunded" : "Under manual review";
			if (isPartial) {
				reasonLabel = "Partial refund adjustment (review required)";
				statusLabel = "Partial refund under review";
			} else if (isAmountUnknown) {
				reasonLabel = "Payment adjustment pending review";
				statusLabel = "Adjustment under review";
			}

			refundItems.push({
				refund_id: `synth-${mb.booking_id}`,
				booking_id: mb.booking_id,
				service_name: mb.service_name || "Home Service",
				provider_name: mb.provider_name || "TaskGenie Provider",
				booking_date: mb.booking_date,
				booking_status: mb.booking_status,
				payment_id: mb.razorpay_payment_id,
				gateway_refund_id: null,
				amount_inr: amountInr,
				amount_paise: amountPaise,
				is_amount_unknown: isAmountUnknown,
				state: isFailed ? "failed" : isProcessed ? "processed" : "unknown",
				request_key: "system-recorded",
				reason_label: reasonLabel,
				status_label: statusLabel,
				last_error: isAmountUnknown
					? "Refund intent not found in records. Manual balance review required before processing."
					: null,
				is_uncertain: isAmountUnknown,
				is_failed: isFailed,
				is_pending: !isFailed && !isProcessed && !isAmountUnknown,
				is_processed: isProcessed,
				can_reconcile: false,
				is_synthetic: true,
				created_at: mb.updated_at,
				updated_at: mb.updated_at,
			});
		}

		// 3. Compute Summary Counts
		const summary = {
			interrupted_count: interruptedCheckouts.length,
			active_holds_count: interruptedCheckouts.filter((c) => c.is_hold_active).length,
			pending_refunds_count: refundItems.filter((r) => r.is_pending).length,
			failed_refunds_count: refundItems.filter((r) => r.is_failed).length,
			uncertain_refunds_count: refundItems.filter((r) => r.is_uncertain).length,
			total_refund_amount_pending: refundItems
				.filter((r) => (r.is_pending || r.is_uncertain) && typeof r.amount_inr === "number" && !isNaN(r.amount_inr))
				.reduce((acc, curr) => acc + curr.amount_inr, 0),
			has_actionable_items:
				interruptedCheckouts.some((c) => c.is_hold_active) ||
				refundItems.some((r) => r.is_failed || r.is_uncertain),
		};

		res.json({
			success: true,
			interrupted_checkouts: interruptedCheckouts,
			refunds: refundItems,
			summary,
		});
	} catch (err) {
		console.error("Error fetching recovery items:", err);
		res.status(500).json({ message: "Failed to load recovery details" });
	}
}

async function resumeCheckout(req, res) {
	const { booking_id } = req.params;
	let client;
	try {
		const snapshot = await readCheckout(booking_id);
		if (snapshot.user_id !== req.user.id) throw new BookingError(403, "Access denied to this booking");
		if (snapshot.payment_method !== "online") throw new BookingError(400, "Only online payment bookings can be resumed");
		const gateway = snapshot.razorpay_payment_id || snapshot.status === "cancelled"
			? { canRetry: false }
			: await checkGateway(snapshot);
		client = await db.connect();
		await client.query("BEGIN");
		const booking = await lockBooking(client, booking_id);

		if (booking.user_id !== req.user.id) {
			throw new BookingError(403, "Access denied to this booking");
		}
		if (booking.razorpay_payment_id || booking.status === "cancelled") {
			await client.query("COMMIT");
			return res.json({
				success: true, can_pay: false, booking: serializeBooking(booking, req.user),
				code: booking.payment_status.startsWith("refund") || booking.payment_status === "partially_refunded"
					? "REFUND_STATUS" : booking.status === "cancelled" ? "BOOKING_CANCELLED" : "PAYMENT_CONFIRMED",
			});
		}
		if (!["pending", "expired"].includes(booking.status)) {
			throw new BookingError(409, `Cannot resume booking with status '${booking.status}'`);
		}
		if (booking.payment_method !== "online") {
			throw new BookingError(400, "Only online payment bookings can be resumed");
		}
		if (!gateway.canRetry || !sameCheckout(snapshot, booking)) {
			await client.query("ROLLBACK");
			return paymentCheckPending(res);
		}
		const isHoldActive = booking.status === "pending" && booking.hold_valid === true;

		if (isHoldActive && booking.razorpay_order_id) {
			// Hold is still active! Can proceed immediately with existing order
			await client.query("COMMIT");
			return res.json({
				success: true,
				can_pay: true,
				slot_renewed: false,
				razorpay_order: booking.razorpay_order_id,
				booking: serializeBooking(booking, req.user),
			});
		}

		// Hold expired: Check if slot is still available to re-hold
		const { activeBookingPredicate } = require("../utils/bookingLifecycle");
		const dateStr = booking.date_string || (booking.date instanceof Date ? booking.date.toISOString().slice(0, 10) : String(booking.date).slice(0, 10));

		const conflict = await client.query(
			`SELECT booking_id FROM bookings
			 WHERE provider_id = $1 AND date = $2::date AND booking_id <> $3
			   AND ${activeBookingPredicate}
			   AND start_time < $4::time AND end_time > $5::time
			 LIMIT 1`,
			[booking.provider_id, dateStr, booking.booking_id, booking.end_time, booking.start_time]
		);

		if (conflict.rows.length > 0) {
			if (booking.status === "pending") {
				assertTransition(booking, { role: "system" }, "expired");
				await client.query("UPDATE bookings SET status = 'expired', updated_at = NOW() WHERE booking_id = $1", [booking.booking_id]);
			}
			await client.query("COMMIT");
			return res.status(409).json({
				success: false,
				can_pay: false,
				reason: "slot_taken",
				message: "This time slot was booked by another customer while checkout was paused. Please choose an available slot or another provider.",
			});
		}

		try {
			const candidate = {
				...booking,
				date: dateStr,
			};
			await require("../services/bookingSchedule").validateSchedule(client, candidate);
			if (String(candidate.end_time).slice(0, 5) !== String(booking.end_time).slice(0, 5)) {
				throw new BookingError(409, "Service duration changed. Please choose an available slot.");
			}
		} catch (schedErr) {
			if (![400, 409].includes(schedErr.status)) throw schedErr;
			if (booking.status === "pending") {
				assertTransition(booking, { role: "system" }, "expired");
				await client.query("UPDATE bookings SET status = 'expired', updated_at = NOW() WHERE booking_id = $1", [booking.booking_id]);
			}
			await client.query("COMMIT");
			return res.status(409).json({
				success: false,
				can_pay: false,
				reason: "schedule_unavailable",
				message: schedErr.message || "The provider's schedule is no longer available for this slot.",
			});
		}

		if (booking.status === "expired") {
			assertTransition(booking, { role: "system" }, "pending");
		}
		const updated = await client.query(
			`UPDATE bookings
			 SET status = 'pending',
			     hold_expires_at = clock_timestamp() + INTERVAL '5 minutes',
			     renewed_hold_at = clock_timestamp(),
			     updated_at = NOW()
			 WHERE booking_id = $1
			 RETURNING *`,
			[booking.booking_id]
		);

		await client.query("COMMIT");

		return res.json({
			success: true,
			can_pay: true,
			slot_renewed: true,
			razorpay_order: booking.razorpay_order_id,
			booking: serializeBooking(updated.rows[0], req.user),
			message: "Slot held for 5 minutes. Please complete payment.",
		});
	} catch (err) {
		if (client) await client.query("ROLLBACK").catch(() => {});
		return respondError(res, err);
	} finally {
		client?.release();
	}
}

async function reconcileCustomerRefund(req, res) {
	const { refund_id } = req.params;
	try {
		const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
		if (!UUID_REGEX.test(refund_id)) {
			return res.status(400).json({
				success: false,
				can_reconcile: false,
				message: "Direct gateway reconciliation is not available for this adjustment record. Please contact support or request a manual review.",
			});
		}

		const check = await db.query(
			`SELECT br.id, b.user_id
			 FROM booking_refunds br
			 JOIN bookings b ON br.booking_id = b.booking_id
			 WHERE br.id = $1`,
			[refund_id]
		);

		if (!check.rows.length) {
			return res.status(404).json({ message: "Refund record not found" });
		}
		if (check.rows[0].user_id !== req.user.id) {
			return res.status(403).json({ message: "Access denied" });
		}

		// Reconcile status with gateway
		let gatewaySynced = false;
		try {
			gatewaySynced = await paymentService.reconcileRefund(refund_id) !== false;
		} catch {
			console.warn(JSON.stringify({ event: "booking_refund_check_failed" }));
		}

		const updated = await db.query(
			`SELECT br.*, b.price AS booking_price, b.status AS booking_status, b.payment_status,
			        s.name AS service_name, pu.name AS provider_name
			 FROM booking_refunds br
			 JOIN bookings b ON br.booking_id = b.booking_id
			 LEFT JOIN services s ON s.id = b.service_id
			 LEFT JOIN users pu ON pu.id = b.provider_id
			 WHERE br.id = $1`,
			[refund_id]
		);

		const refund = updated.rows[0] || null;
		if (refund?.last_error) refund.last_error = "This refund needs another status check or support review.";

		if (!gatewaySynced) {
			return res.status(502).json({
				success: false,
				synced: false,
				message: "Could not sync with payment gateway. Displaying last recorded status.",
				refund,
			});
		}

		res.json({
			success: true,
			synced: true,
			message: "Refund status checked.",
			refund,
		});
	} catch {
		console.error(JSON.stringify({ event: "booking_refund_status_unavailable" }));
		res.status(500).json({ message: "Could not check refund status at this moment. Please try again." });
	}
}

module.exports = {
	paymentService,
	createBooking,
	updateBookingAddress,
	getUserHistory,
	updateBookingStatus,
	verifyPayment,
	handleRazorpayWebhook,
	getRecentProviderBookings,
	getUpcomingBookings,
	getProviderHistory,
	regenerateCompletionOtp,
	cancelUnpaidBooking,
	getRecoveryItems,
	resumeCheckout,
	reconcileCustomerRefund,
	getBookingTimeline,
};

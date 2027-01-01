// The part of the API worth reading first, not every route. test/apiDocs.test.js fails if a
// path here stops existing or if a route under /auth is missing from it.
const str = (more = {}) => ({ type: "string", ...more });
const uuid = str({ format: "uuid" }), num = { type: "number" }, int = { type: "integer" }, bool = { type: "boolean" };
const obj = (properties, required = Object.keys(properties)) => ({ type: "object", required, properties });
const list = (items) => ({ type: "array", items });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

const WHY = {
	400: "Something in the request is wrong; the message says what", 401: "Not signed in, or the session was ended", 403: "Signed in, but not allowed",
	404: "Not found, or not yours", 409: "Conflicts with what is already there", 429: "Too many tries; see Retry-After", 503: "Busy or a provider is down; retry after Retry-After seconds",
};

function route(tag, summary, { description, body, query = [], header = [], ok = {}, status = 200, errors = [], open = false } = {}) {
	return { tag, summary, description, body, query, header, ok, status, errors, open };
}
const page = [["page", int], ["limit", int]];
const code = str({ example: "123456" }), password = str({ format: "password", minLength: 8, maxLength: 72 }), email = str({ format: "email" });
const signedIn = obj({ token: str(), user: ref("User") });

const routes = {
	"POST /api/auth/register": route("Sign-in", "Create an account", { open: true, status: 201, body: obj({ name: str(), email, password, role: str({ enum: ["customer", "provider"] }), phone: str(), captchaToken: str() }, ["name", "email", "password", "role", "captchaToken"]), ok: signedIn, errors: [400, 429] }),
	"POST /api/auth/login": route("Sign-in", "Sign in with a password", { open: true, description: "Unknown address and wrong password get the same answer in the same time.", body: obj({ email, password: str({ format: "password" }), captchaToken: str() }), ok: signedIn, errors: [401, 429] }),
	"POST /api/auth/login/two-factor": route("Sign-in", "Finish signing in with a code", { open: true, description: "When sign-in answers two_factor_required, send its challenge here with a code from the app or a recovery code. Each code works once.", body: obj({ challenge: str(), code }), ok: signedIn, errors: [401, 429] }),
	"GET /api/auth/two-factor": route("Two-step sign-in", "Is it on, and did this session pass it?", { ok: obj({ enabled: bool, passed: bool, recovery_codes_left: int }) }),
	"POST /api/auth/two-factor/setup": route("Two-step sign-in", "Get a QR code to scan", { description: "Administrators only. Changing phones also needs a current code.", body: obj({ password: str({ format: "password" }), code }, []), ok: obj({ secret: str(), qr: str() }), errors: [400, 403, 429] }),
	"POST /api/auth/two-factor/confirm": route("Two-step sign-in", "Turn it on", { description: "Returns ten recovery codes, once, and signs out every other device.", body: obj({ code }), ok: obj({ recovery_codes: list(str()) }), errors: [400, 403, 409, 429] }),
	"POST /api/auth/google": route("Sign-in", "Sign in with Google", { open: true, description: "Refuses addresses Google hasn't verified. If the address was registered here with a password but never proved, that password is removed.", body: obj({ googleToken: str(), lat: num, lng: num }, ["googleToken"]), ok: signedIn, errors: [401, 403, 429] }),
	"POST /api/auth/set-role": route("Sign-in", "Choose customer or provider, once", { body: obj({ role: str({ enum: ["customer", "provider"] }) }), ok: signedIn, errors: [403] }),
	"GET /api/auth/me": route("Sign-in", "The signed-in person", { ok: obj({ user: ref("User") }) }),
	"POST /api/auth/logout": route("Sessions", "End this session"),
	"GET /api/auth/sessions": route("Sessions", "Devices signed in to this account", { ok: obj({ sessions: list(ref("Session")) }) }),
	"DELETE /api/auth/sessions/{id}": route("Sessions", "Sign one device out", { errors: [404] }),
	"POST /api/auth/sessions/end-others": route("Sessions", "Sign out every other device"),
	"POST /api/auth/forgot-password": route("Passwords", "Ask for a reset link", { open: true, description: "The answer is the same whether or not the account exists.", body: obj({ email }), errors: [429] }),
	"PUT /api/auth/reset-password/{resetToken}": route("Passwords", "Use a reset link", { open: true, description: "Works once, for an hour, and ends every session.", body: obj({ password }), errors: [400, 429] }),
	"POST /api/auth/update-password": route("Passwords", "Change the password", { description: "Ends every other session.", body: obj({ currentPassword: str({ format: "password" }), newPassword: password }, ["newPassword"]), errors: [400, 401, 409] }),
	"POST /api/auth/request-email-change": route("Passwords", "Send a code to a new address", { body: obj({ newEmail: email }), errors: [400, 429, 503] }),
	"POST /api/auth/verify-email-change": route("Passwords", "Confirm the new address", { description: "Five guesses, counted before they are checked.", body: obj({ otp: code }), errors: [400, 409, 429] }),

	"GET /api/services/v1": route("Browse", "All services", { open: true }),
	"GET /api/providers/v1": route("Browse", "Find providers", { open: true, description: "Without a day this ranks everyone nearby. With one, only providers who are really free then, travel time included. Paging is in X-Total-Count and X-Has-More.", query: [["service", str()], ["lat", num], ["lng", num], ["radius", num], ["sort_by", str({ enum: ["recommended", "distance", "rating", "price_asc", "price_desc"] })], ["min_rating", num], ["max_price", num], ["date", str({ format: "date" })], ["start_time", str({ example: "10:00" })], ...page], errors: [400, 503] }),
	"GET /api/providers/v1/{id}/availability": route("Browse", "Free slots for one provider", { open: true, query: [["lat", num], ["lng", num], ["service_id", uuid], ["from", str({ format: "date" })], ["days", int]], errors: [400, 404, 409] }),
	"GET /api/reviews": route("Browse", "Reviews", { open: true, query: [["rating", int], ["service", str()], ["search", str()], ...page] }),

	"POST /api/bookings": route("Bookings", "Book a slot", { status: 201, description: "Send an Idempotency-Key and retry freely: the same key returns the same booking (200, duplicate: true), and a different body under that key is refused. PostgreSQL guarantees one winner per slot.", header: [["Idempotency-Key", str({ maxLength: 128 })]], body: obj({ provider_id: str(), service_id: uuid, date: str({ format: "date" }), start_time: str({ example: "10:00" }), address: str(), latitude: num, longitude: num, payment_method: str({ enum: ["online", "cod"] }), customer_note: str({ maxLength: 500 }) }, ["provider_id", "service_id", "date", "start_time", "address", "latitude", "longitude"]), ok: obj({ booking: ref("Booking"), razorpay_order: str({ nullable: true }) }), errors: [400, 409, 429, 503] }),
	"POST /api/bookings/verify-payment": route("Bookings", "Finish an online payment", { description: "Checks the signature, then asks Razorpay for the payment. Safe to repeat, and safe against the webhook arriving at the same time.", body: obj({ razorpay_order_id: str(), razorpay_payment_id: str(), razorpay_signature: str() }), ok: obj({ booking: ref("Booking"), already_paid: bool, refund_pending: bool }), errors: [400, 403, 409] }),
	"POST /api/bookings/webhook": route("Bookings", "Razorpay's own message", { open: true, description: "Verified by HMAC over the raw body. Each event is applied once.", header: [["X-Razorpay-Signature", str()]], errors: [400] }),
	"GET /api/bookings/{booking_id}": route("Bookings", "One booking", { ok: ref("Booking"), errors: [403, 404] }),
	"PUT /api/bookings/{booking_id}/status": route("Bookings", "Accept, start, finish, cancel or report a no-show", { description: "Who may do what is a state machine. Starting and finishing need the customer's code; wrong codes lock it.", body: obj({ status: str({ enum: ["confirmed", "in_progress", "completed", "cancelled", "no_show"] }), otp_provided: str({ example: "1234" }), cancellation_reason: str(), seen_date: str({ format: "date", description: "When accepting: the day on screen. Refused if the customer has moved the booking since." }), seen_start_time: str({ example: "10:00" }) }, ["status"]), errors: [400, 403, 409, 429] }),
	"GET /api/bookings/{booking_id}/timeline": route("Bookings", "Everything that happened to a booking", { errors: [404] }),
	"GET /api/bookings/{booking_id}/reschedule": route("Bookings", "Times a booking can move to", { description: "can_move is false with a reason when it has to stay. The booking's own slot counts as free.", ok: obj({ can_move: bool, reason: str({ nullable: true }), moves_left: int, current: obj({ date: str({ format: "date" }), start: str(), end: str() }), days: list(obj({ date: str({ format: "date" }), slots: list(obj({ start: str(), end: str() })) })) }), errors: [404, 503] }),
	"POST /api/bookings/{booking_id}/reschedule": route("Bookings", "Move a booking", { description: "The same booking, price, payment and codes at another time. Twice at most, and up to 2 hours before an accepted job. Safe to repeat.", body: obj({ date: str({ format: "date" }), start_time: str({ example: "10:00" }) }), ok: obj({ booking: ref("Booking") }), errors: [400, 404, 409, 429, 503] }),
	"GET /api/bookings/{booking_id}/receipt": route("Bookings", "What was paid and what came back", { description: "Amounts are in paise. 409 until something has been paid.", errors: [404, 409] }),
	"GET /api/bookings/user/history": route("Bookings", "A customer's bookings", { query: [["type", str({ enum: ["upcoming", "history"] })], ["search", str()], ["min_price", num], ...page] }),

	"GET /api/providers/v1/{id}/time-off": route("Provider calendar", "Coming days off", { ok: obj({ time_off: list(ref("TimeOff")) }), errors: [403, 404] }),
	"POST /api/providers/v1/{id}/time-off": route("Provider calendar", "Close days to new bookings", { status: 201, description: "Up to 60 days at a time, a year ahead. Jobs already booked stay booked; jobs_still_booked counts them.", body: obj({ from: str({ format: "date" }), to: str({ format: "date" }), note: str({ maxLength: 120 }) }, ["from"]), ok: obj({ time_off: list(ref("TimeOff")), jobs_still_booked: int }), errors: [400, 403, 404] }),
	"DELETE /api/providers/v1/{id}/time-off": route("Provider calendar", "Open days again", { query: [["from", str({ format: "date" })], ["to", str({ format: "date" })]], ok: obj({ time_off: list(ref("TimeOff")) }), errors: [400, 403, 404] }),

	"GET /api/chat/{bookingId}/messages": route("Chat", "Messages, by cursor", { query: [["before", str()], ["after", str()], ["limit", int]], errors: [403] }),
	"POST /api/chat/{bookingId}/messages": route("Chat", "Send a message", { errors: [400, 403, 429] }),
	"DELETE /api/users/{id}": route("Account", "Delete an account", { description: "Personal details are erased. Bookings and ledger entries stay, without a name. Refused while a booking, refund, dispute or balance is open.", errors: [403, 409] }),
	"GET /api/admin/audit": route("Admin", "What administrators did", { query: [["before", str({ description: "next_cursor from the previous page" })], ["limit", int]], errors: [403] }),
};

const paths = {};
for (const [key, r] of Object.entries(routes)) {
	const [method, path] = key.split(" ");
	const at = (where) => ([name, schema]) => ({ name, in: where, required: where === "path", schema });
	const responses = { [r.status]: { description: "Done", content: { "application/json": { schema: r.ok } } } };
	for (const status of [...new Set([...r.errors, ...(r.open ? [] : [401])])]) responses[status] = { description: WHY[status], content: { "application/json": { schema: ref("Error") } } };
	(paths[path] ||= {})[method.toLowerCase()] = {
		tags: [r.tag], summary: r.summary, description: r.description, ...(r.open ? { security: [] } : {}),
		parameters: [...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => at("path")([name, str()])), ...r.query.map(at("query")), ...r.header.map(at("header"))],
		...(r.body && { requestBody: { required: true, content: { "application/json": { schema: r.body } } } }), responses,
	};
}

module.exports = {
	openapi: "3.0.3",
	info: { title: "TaskGenie API", version: "1.0.0", description: "Home services: find someone nearby, book a slot, pay, chat.\n\nSign in, then press Authorize and paste the token. Every response carries X-Request-Id; quote it when something goes wrong." },
	servers: [{ url: "/" }],
	security: [{ session: [] }],
	paths,
	components: {
		securitySchemes: { session: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
		schemas: {
			Error: obj({ error: str(), request_id: str() }, []),
			User: obj({ id: uuid, name: str(), email, role: str({ enum: ["customer", "provider", "admin"], nullable: true }), custom_id: str({ nullable: true }), photo: str({ nullable: true }), phone: str({ nullable: true }), isGoogleUser: bool, created_at: str({ format: "date-time" }) }),
			Session: obj({ id: uuid, device: str({ example: "Chrome on Windows" }), created_at: str({ format: "date-time" }), last_seen_at: str({ format: "date-time" }), current: bool }),
			Booking: obj({ booking_id: uuid, provider_id: uuid, user_id: uuid, date: str({ format: "date" }), start_time: str(), end_time: str(), status: str({ enum: ["pending", "booked", "confirmed", "in_progress", "completed", "cancelled", "expired", "no_show"] }), payment_method: str({ enum: ["online", "cod"] }), payment_status: str(), price: num, customer_note: str({ nullable: true }) }),
			TimeOff: obj({ from: str({ format: "date" }), to: str({ format: "date" }), days: int, note: str() }),
		},
	},
};

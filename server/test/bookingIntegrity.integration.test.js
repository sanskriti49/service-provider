const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID, createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

function load(filename, stubs) {
	const target = path.resolve(__dirname, filename), instance = new Module(target, module);
	instance.filename = target; instance.paths = Module._nodeModulePaths(path.dirname(target));
	const original = instance.require.bind(instance);
	instance.require = (name) => Object.hasOwn(stubs, name) ? stubs[name] : original(name);
	instance._compile(fs.readFileSync(target, "utf8"), target);
	return instance.exports;
}
const response = () => ({ statusCode: 200, status(n) { this.statusCode=n; return this; }, json(data) { this.data=data; return this; } });
const url = process.env.BOOKING_TEST_DATABASE_URL;
if (process.env.REQUIRE_INTEGRATION_TESTS === "1" && !url) throw new Error("BOOKING_TEST_DATABASE_URL is required");
test("booking integrity: actual controllers, PostgreSQL constraints, concurrent captures and refund recovery", { skip: !url, timeout: 120000 }, async (t) => {
	const { Pool } = require("pg");
	const admin = new Pool({ connectionString: url });
	const schema = `booking_test_${randomUUID().replaceAll("-", "")}`;
	await admin.query(`CREATE SCHEMA ${schema}`);
	const pool = new Pool({ connectionString: url, options: `-c search_path=${schema},public` });
	t.after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
	const stubDb = { query: (...args) => pool.query(...args), connect: () => pool.connect() };
	const ddl = load("../migrations/create_tables.js", { "../config/db": stubDb }).queries;
	for (const table of ["users", "services", "providers", "provider_services", "availability_slots", "bookings", "provider_master_availability", "provider_date_exceptions", "reviews", "notifications", "disputes", "platform_settings"]) {
		await pool.query(ddl.find((query) => query.startsWith(`CREATE TABLE IF NOT EXISTS public.${table} (`)).replaceAll("public.", `${schema}.`));
	}
	await pool.query("INSERT INTO platform_settings (key, value) VALUES ('commission_rate', '{\"percentage\": 15, \"min_fee\": 50}'::jsonb) ON CONFLICT (key) DO NOTHING");
	await pool.query("ALTER TABLE providers ADD COLUMN status text NOT NULL DEFAULT 'pending'");
	const migration = fs.readFileSync(path.join(__dirname, "../migrations/20261011_booking_integrity.sql"), "utf8").replaceAll("public.", `${schema}.`);
	await pool.query(migration); await pool.query(migration);
	const recoveryMigration = require("../migrations/migrate_booking_integrity").recoverySchema.replaceAll("public.", `${schema}.`);
	await pool.query(recoveryMigration); await pool.query(recoveryMigration);
	const replacementMigration = require("../migrations/migrate_booking_integrity").replacementSchema.replaceAll("public.", `${schema}.`);
	await pool.query(replacementMigration); await pool.query(replacementMigration);
	const { outboxSchema } = require("../migrations/migrate_notification_outbox");
	await pool.query(outboxSchema.replaceAll("public.", `${schema}.`));
	const { reliabilitySchema } = require("../migrations/migrate_reliability");
	await pool.query(reliabilitySchema.replaceAll("public.", `${schema}.`));
	await pool.query(reliabilitySchema.replaceAll("public.", `${schema}.`));
	const { providerLedgerSchema } = require("../migrations/migrate_provider_ledger");
	await pool.query(providerLedgerSchema.replaceAll("public.", `${schema}.`));
	await pool.query(providerLedgerSchema.replaceAll("public.", `${schema}.`));
	const { lifecycleSchema, rescheduleSchema } = require("../migrations/pending");
	for (const sql of [lifecycleSchema, rescheduleSchema]) for (let run = 0; run < 2; run++) await pool.query(sql.replaceAll("public.", `${schema}.`));
	const { EventQueue } = require("../utils/eventQueue");
	const eventQueue = new EventQueue({ db: stubDb });
	await pool.query("CREATE FUNCTION fixture_coordinate_sync() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$");
	await pool.query("CREATE TRIGGER fixture_user_sync BEFORE INSERT OR UPDATE OF lat,lng ON users FOR EACH ROW EXECUTE FUNCTION fixture_coordinate_sync()");
	await pool.query("CREATE TRIGGER fixture_booking_sync BEFORE UPDATE OF latitude,longitude ON bookings FOR EACH ROW EXECUTE FUNCTION fixture_coordinate_sync()");
	await pool.query("ALTER TABLE bookings DISABLE TRIGGER fixture_booking_sync");
	const triggerDefinitions=(await pool.query("SELECT tgname,tgenabled,pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgname IN ('fixture_user_sync','fixture_booking_sync') ORDER BY tgname")).rows;
	const locationMigration = fs.readFileSync(path.join(__dirname,"../migrations/20261014_booking_search_radius.sql"),"utf8").replaceAll("public.",`${schema}.`);
	await pool.query(locationMigration); await pool.query(locationMigration);
	assert.deepEqual((await pool.query("SELECT tgname,tgenabled,pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE tgname IN ('fixture_user_sync','fixture_booking_sync') ORDER BY tgname")).rows,triggerDefinitions);
	// The token check reads people from the real database module, which this file never connects.
	const signIn=({id,role})=>{const cache=require("../utils/cache");cache.set(`auth_user:${id}`,{id,role},60000);cache.set(`auth_session:s-${id}`,{id:`s-${id}`,user_id:id,two_factor_at:new Date()},60000);};
	const customer=randomUUID(), other=randomUUID(), provider=randomUUID(), service=randomUUID();
	for (const [id,role] of [[customer,"customer"],[other,"customer"],[provider,"provider"]]) await pool.query("INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,'Test',$2,'unused',$3,$4,12,77)", [id,`${id}@example.com`,role,`${role === "provider" ? "SRV" : "CUS"}${id.replaceAll("-", "").slice(0,20).toUpperCase()}`]);
	await pool.query("UPDATE users SET location='Confirmed fixture base' WHERE id=$1",[provider]);
	await pool.query("CREATE TABLE user_addresses(id serial PRIMARY KEY,user_id uuid REFERENCES users(id),full_address text,lat double precision,lng double precision,updated_at timestamptz DEFAULT NOW())");
	await pool.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'House Cleaning','Test',1200,'cleaning')", [service]);
	await pool.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [provider]);
	await pool.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,1200)", [provider,service]);
	for(let day=0;day<7;day++) await pool.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) VALUES($1,$2,'08:00','20:00')", [provider,day]);
	process.env.RAZORPAY_KEY_ID="rzp_live_testfixture"; process.env.RAZORPAY_KEY_SECRET="isolated-secret"; process.env.RAZORPAY_WEBHOOK_SECRET="isolated-webhook";
	const orders=new Map(), payments=new Map(), refunds=[], notices=[]; let orderSequence=0, refundCalls=0, loseRefundResponse=false;
	const gateway = { orders: {
		create: async (options) => {
			const order = { ...options, id: `order_${++orderSequence}` };
			orders.set(order.id, order);
			return order;
		},
		all: async ({ receipt }) => ({ items: [...orders.values()].filter((order) => order.receipt === receipt) }),
		fetch: async (id) => {
			const attempts = [...payments.values()].filter((payment) => payment.order_id === id);
			const paid = attempts.some((payment) => payment.status === "captured");
			return { ...orders.get(id), attempts: attempts.length, amount_paid: paid ? 120000 : 0,
				status: paid ? "paid" : attempts.length ? "attempted" : "created" };
		},
		fetchPayments: async (id) => ({items:[...payments.values()].filter((p)=>p.order_id===id)}),
	}, payments: {
		fetch: async(id) => { if(!payments.has(id)) throw new Error("Unknown fixture payment"); return payments.get(id); },
		fetchMultipleRefund: async(id,{skip=0,count=100}={}) => ({items:refunds.filter((r)=>r.payment_id===id).slice(skip,skip+count)}),
		refund: async(id,input) => { refundCalls++; const result={id:`rfnd_${refundCalls}`,payment_id:id,amount:input.amount,receipt:input.receipt,status:"processed"}; refunds.push(result); if(loseRefundResponse) {loseRefundResponse=false;throw new Error("Lost gateway response");} return result; },
	}, refunds: { fetch: async(id)=>refunds.find((r)=>r.id===id) } };
	const schedule=load("../services/bookingSchedule.js", {"../utils/geoUtils":{...require("../utils/geoUtils"),getDirectionalTravelDurations:async(origin,destinations)=>({to:destinations.map(()=>5),from:destinations.map(()=>7)})}});
	const payment=load("../services/paymentService.js", {"./bookingSchedule":schedule});
	const controller=load("../controllers/bookingController.js", { "../services/paymentService":payment,"../services/bookingSchedule":schedule, "../config/db":stubDb, razorpay:class {constructor(){Object.assign(this,gateway);}}, "../utils/eventQueue":eventQueue, "../utils/sendEmail":async()=>{}, "../utils/notificationService":{sendNotification:async(input)=>notices.push(input)}, "../utils/distributedLock":{acquireLock:async()=>({acquired:true}),releaseLock:async()=>{}}, "../utils/circuitBreaker":{createProtectedBreaker:(action)=>({fire:action})} });
	const actor = {id:customer,role:"customer"};
	const book = async (start="10:00", method="online", extra={}, key) => { const res=response(); await controller.createBooking({user:actor,headers:key ? {"idempotency-key":key} : {},body:{provider_id:provider,service_id:service,date:"2040-01-02",start_time:start,address:"Test service address",payment_method:method,latitude:12,longitude:77,...extra}},res); return res; };
	const capture = (booking,id=`pay_${randomUUID().replaceAll("-", "")}`) => {const payment={id,order_id:booking.razorpay_order_id,amount:120000,currency:"INR",status:"captured",captured:true};payments.set(id,payment);return payment;};
	await t.test("booking status and both email intents commit together; an outbox write failure rolls back the status", async () => {
		const change = async (id) => { const res=response(); await controller.updateBookingStatus({user:actor,params:{booking_id:id},body:{status:"cancelled"}},res); return res; };
		const first=(await book("10:00","cod",{date:"2040-05-01"})).data.booking;
		const changed=await change(first.booking_id); assert.equal(changed.statusCode,200,JSON.stringify(changed.data));
		const jobs=await pool.query("SELECT * FROM notification_outbox WHERE payload->>'message' LIKE $1",[`%${first.booking_id}%`]);
		assert.equal(jobs.rows.length,2); assert.ok(jobs.rows.every(row=>row.status==="pending"));
		const notifJobs=await pool.query("SELECT * FROM notification_outbox WHERE payload->'notifData'->>'booking_id'=$1 AND payload->>'type'='booking_status'",[first.booking_id]);
		assert.equal(notifJobs.rows.length,1); assert.equal(notifJobs.rows[0].event_type,"SEND_NOTIFICATION");
		assert.equal(notifJobs.rows[0].status,"pending");
		const second=(await book("10:00","cod",{date:"2040-05-02"})).data.booking;
		await pool.query("CREATE FUNCTION reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture outbox failure'; END $$");
		await pool.query("CREATE TRIGGER reject_outbox BEFORE INSERT ON notification_outbox FOR EACH ROW EXECUTE FUNCTION reject_outbox()");
		try {
			const failed=await change(second.booking_id); assert.equal(failed.statusCode,500);
			assert.equal((await pool.query("SELECT status FROM bookings WHERE booking_id=$1",[second.booking_id])).rows[0].status,second.status);
			assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM notification_outbox WHERE payload->>'message' LIKE $1",[`%${second.booking_id}%`])).rows[0].count,0);
		} finally { await pool.query("DROP TRIGGER reject_outbox ON notification_outbox"); }
	});
	await t.test("customer coordinates, default/expanded radius and address edits survive actual PostgreSQL storage",async()=>{
		const missing=await book("10:00","cod",{date:"2040-04-01",latitude:null,longitude:null});assert.equal(missing.statusCode,400);
		const far=await book("10:00","cod",{date:"2040-04-01",latitude:12.05,longitude:77.7});assert.equal(far.statusCode,409);assert.match(far.data.message,/50 km/);
		const created=await book("10:00","cod",{date:"2040-04-01",latitude:12.05,longitude:77.7,radius:100});assert.equal(created.statusCode,201,JSON.stringify(created.data));
		const b=(await pool.query("SELECT * FROM bookings WHERE booking_id=$1",[created.data.booking.booking_id])).rows[0];
		assert.equal(b.search_radius_km,100);assert.equal(b.latitude,12.05);assert.equal(b.longitude,77.7);
		assert.notEqual(b.latitude,12);assert.notEqual(b.longitude,77);
		const denied=response();await controller.updateBookingAddress({user:actor,params:{booking_id:b.booking_id},body:{address:"Customer moved outside radius",latitude:12,longitude:79}},denied);assert.equal(denied.statusCode,409);
		assert.equal((await pool.query("SELECT address FROM bookings WHERE booking_id=$1",[b.booking_id])).rows[0].address,b.address);
		const changed=response();await controller.updateBookingAddress({user:actor,params:{booking_id:b.booking_id},body:{address:"Confirmed customer address",latitude:12.06,longitude:77.71}},changed);assert.equal(changed.statusCode,200,JSON.stringify(changed.data));
	});
	await t.test("a just-inside-radius customer point retains precision through persistence and payment finalization",async()=>{
		const latitude=12+(0.9999999/6371.00877141506)*(180/Math.PI),longitude=77;
		const created=await book("10:00","online",{date:"2040-04-05",latitude,longitude,radius:1});assert.equal(created.statusCode,201,JSON.stringify(created.data));
		const b=(await pool.query("SELECT * FROM bookings WHERE booking_id=$1",[created.data.booking.booking_id])).rows[0];
		assert.equal(b.latitude,latitude);assert.equal(b.longitude,longitude);assert.equal(b.search_radius_km,1);
		const result=await controller.paymentService.finalize(b.razorpay_order_id,capture(b),actor);assert.equal(result.late,false);assert.equal(result.booking.status,"booked");
	});
	await t.test("legacy missing locations block travel and require owner confirmation of the unchanged address",async()=>{
		const b=(await book("10:00","cod",{date:"2040-04-02"})).data.booking;
		await pool.query("UPDATE bookings SET latitude=NULL,longitude=NULL,created_at=NOW()-INTERVAL '1 hour' WHERE booking_id=$1",[b.booking_id]);
		await assert.rejects(schedule.getAvailability(stubDb,{provider_id:provider,service_id:service,latitude:12,longitude:77,from:"2040-04-02",days:1}),{status:409});
		assert.equal((await book("16:00","cod",{date:"2040-04-02"})).statusCode,409);
		for(const [user,body,status] of [[{id:other,role:"customer"},{address:b.address,confirm_location:true},403],[actor,{address:"Moved elsewhere",confirm_location:true},409],[actor,{address:b.address},409]]) {
			const res=response();await controller.updateBookingAddress({user,params:{booking_id:b.booking_id},body:{...body,latitude:12.01,longitude:77.01}},res);assert.equal(res.statusCode,status);
		}
		const repaired=response();await controller.updateBookingAddress({user:actor,params:{booking_id:b.booking_id},body:{address:b.address,latitude:12.01,longitude:77.01,confirm_location:true}},repaired);assert.equal(repaired.statusCode,200,JSON.stringify(repaired.data));
		const days=await schedule.getAvailability(stubDb,{provider_id:provider,service_id:service,latitude:12,longitude:77,from:"2040-04-02",days:1});assert.ok(days[0].free_slots.length>0);
		for(const slot of days[0].free_slots)await schedule.validateSchedule(stubDb,{provider_id:provider,service_id:service,date:"2040-04-02",start_time:slot.start,latitude:12,longitude:77});
	});
	await t.test("confirmed batch repairs validate all jobs together and roll back stale or unsafe input",async()=>{
		const jobs=[(await book("10:00","cod",{date:"2040-04-03"})).data.booking,(await book("16:00","cod",{date:"2040-04-03"})).data.booking];
		await pool.query("UPDATE bookings SET latitude=NULL,longitude=NULL WHERE booking_id=ANY($1::uuid[])",[jobs.map(b=>b.booking_id)]);
		const {repairLocations}=require("../scripts/locationIntegrity");
		const manifest=jobs.map(b=>({kind:"booking",id:b.booking_id,expected_address:b.address,latitude:12,longitude:77,confirmed:true}));
		await assert.rejects(repairLocations(stubDb,[manifest[0],{...manifest[1],expected_address:"Stale address"}],schedule,{delPattern:()=>{}}),{status:409});
		assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM bookings WHERE booking_id=ANY($1::uuid[]) AND latitude IS NULL",[jobs.map(b=>b.booking_id)])).rows[0].count,2);
		assert.equal((await repairLocations(stubDb,manifest,schedule,{delPattern:()=>{}})).repaired.length,2);
	});
	await t.test("captured payment with an unconfirmed legacy location is recorded and refunded rather than activating",async()=>{
		const b=(await book("10:00","online",{date:"2040-04-04"})).data.booking;
		await pool.query("UPDATE bookings SET latitude=NULL,longitude=NULL WHERE booking_id=$1",[b.booking_id]);
		const result=await controller.paymentService.finalize(b.razorpay_order_id,capture(b),actor);
		assert.equal(result.late,true);assert.equal(result.booking.status,"expired");assert.equal(result.booking.payment_status,"refund_pending");
		assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM booking_refunds WHERE booking_id=$1",[b.booking_id])).rows[0].count,1);
	});
	await t.test("location audit is read-only and confirmed saved/provider repairs preserve labels and recheck booked jobs",async()=>{
		const {auditLocations,repairLocations}=require("../scripts/locationIntegrity");
		const a=(await pool.query("INSERT INTO user_addresses(user_id,full_address) VALUES($1,'Unchanged fixture saved address') RETURNING id",[customer])).rows[0];
		const audit=await auditLocations(stubDb);assert.ok(audit.issues.some(r=>r.kind==="address"&&r.id===String(a.id)));assert.ok(!JSON.stringify(audit).includes("Unchanged fixture saved address"));
		await repairLocations(stubDb,[{kind:"address",id:String(a.id),expected_address:"Unchanged fixture saved address",latitude:0,longitude:0,confirmed:true}],schedule,{delPattern:()=>{}});
		assert.deepEqual((await pool.query("SELECT full_address,lat,lng FROM user_addresses WHERE id=$1",[a.id])).rows[0],{full_address:"Unchanged fixture saved address",lat:0,lng:0});
		const base={kind:"provider",id:provider,expected_address:"Confirmed fixture base",latitude:14,longitude:79,confirmed:true};
		await assert.rejects(repairLocations(stubDb,[base],schedule,{delPattern:()=>{}}),{status:409});
		assert.equal((await pool.query("SELECT lat FROM users WHERE id=$1",[provider])).rows[0].lat,12);
		await repairLocations(stubDb,[{...base,latitude:12.001,longitude:77.001}],schedule,{delPattern:()=>{}});
		assert.equal((await pool.query("SELECT location FROM users WHERE id=$1",[provider])).rows[0].location,base.expected_address);
	});
	await t.test("forged prefixes/signatures and unbound booking IDs cannot mark paid", async()=>{
		const created=await book("10:00","online",{date:"2040-05-01"}); assert.equal(created.statusCode,201,JSON.stringify(created.data)); const b=created.data.booking;
		const res=response(); await controller.verifyPayment({user:actor,body:{razorpay_order_id:"test_order_fake",razorpay_payment_id:"pay_fake",razorpay_signature:"fake",booking_id:b.booking_id}},res); assert.equal(res.statusCode,400);
		const payment=capture(b);const sig=createHmac("sha256",process.env.RAZORPAY_KEY_SECRET).update(`${payment.order_id}|${payment.id}`).digest("hex");
		const denied=response(); await controller.verifyPayment({user:{id:other,role:"customer"},body:{razorpay_order_id:payment.order_id,razorpay_payment_id:payment.id,razorpay_signature:sig}},denied);assert.equal(denied.statusCode,403);
		await controller.cancelUnpaidBooking({user:actor,params:{booking_id:b.booking_id}},response());
	});
	await t.test("expired hold replacement survives concurrent callback/webhook finalization",async()=>{
		const a=(await book()).data.booking; await pool.query("UPDATE bookings SET hold_expires_at=NOW()-INTERVAL '1 minute' WHERE booking_id=$1",[a.booking_id]);
		const replacement=await book("10:00","cod");assert.equal(replacement.statusCode,201,JSON.stringify(replacement.data));
		const payment=capture(a);const outcomes=await Promise.all([controller.paymentService.finalize(payment.order_id,payment,actor),controller.paymentService.finalize(payment.order_id,payment)]);
		assert.equal(outcomes.filter((r)=>r.duplicate).length,1);
		const saved=(await pool.query("SELECT * FROM bookings WHERE booking_id=$1",[a.booking_id])).rows[0];assert.equal(saved.status,"expired");assert.equal(saved.payment_status,"refund_pending");
		assert.equal((await pool.query("SELECT * FROM booking_refunds WHERE booking_id=$1",[a.booking_id])).rows.length,1);
	});
	await t.test("valid concurrent captures activate once; mismatch cannot change financial state",async()=>{
		const created=await book("16:00");assert.equal(created.statusCode,201,JSON.stringify(created.data));const b=created.data.booking,payment=capture(b);
		await assert.rejects(controller.paymentService.finalize(payment.order_id,{...payment,amount:1},actor),{status:409});
		const result=await Promise.all([controller.paymentService.finalize(payment.order_id,payment,actor),controller.paymentService.finalize(payment.order_id,payment)]);
		assert.equal(result.filter((r)=>!r.duplicate).length,1);
	});
	await t.test("address IDOR, terminal resurrection, and admin/provider OTP disclosures are rejected",async()=>{
		const b=(await pool.query("SELECT * FROM bookings WHERE status='booked' LIMIT 1")).rows[0];
		const denied=response();await controller.updateBookingAddress({user:{id:other,role:"customer"},params:{booking_id:b.booking_id},body:{address:"Attacker address",latitude:12,longitude:77}},denied);assert.equal(denied.statusCode,403);
		const moved=response();await controller.updateBookingAddress({user:actor,params:{booking_id:b.booking_id},body:{address:"Customer's corrected address",latitude:12,longitude:77}},moved);assert.equal(moved.statusCode,200);
		const cancelled=response();await controller.updateBookingStatus({user:actor,params:{booking_id:b.booking_id},body:{status:"cancelled"}},cancelled);assert.equal(cancelled.statusCode,200,JSON.stringify(cancelled.data));assert.equal(cancelled.data.booking.payment_status,"refund_pending");
		const revived=response();await controller.updateBookingStatus({user:{id:provider,role:"provider"},params:{booking_id:b.booking_id},body:{status:"confirmed"}},revived);assert.equal(revived.statusCode,409);
		const {serializeBooking}=require("../utils/bookingLifecycle");for(const user of [{id:provider,role:"provider"},{id:randomUUID(),role:"admin"}])assert.equal(serializeBooking(b,user).otp,undefined);
	});
	await t.test("refund submission with lost response reconciles without double refund",async()=>{
		const intent=(await pool.query("SELECT * FROM booking_refunds ORDER BY created_at LIMIT 1")).rows[0];loseRefundResponse=true;
		await assert.rejects(controller.paymentService.reconcileRefund(intent.id));assert.equal(refundCalls,1);
		await controller.paymentService.reconcileRefund(intent.id);assert.equal(refundCalls,1);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1",[intent.booking_id])).rows[0].payment_status,"refunded");
	});
	await t.test("database rejects duplicate payment, invalid states/times and overlapping active bookings",async()=>{
		const b=(await pool.query("SELECT * FROM bookings WHERE payment_method='cod' LIMIT 1")).rows[0];
		await assert.rejects(pool.query("UPDATE bookings SET end_time=start_time WHERE booking_id=$1",[b.booking_id]),{code:"23514"});
		await assert.rejects(pool.query("UPDATE bookings SET status='invented' WHERE booking_id=$1",[b.booking_id]),{code:"23514"});
		const existing=(await pool.query("SELECT razorpay_payment_id FROM bookings WHERE razorpay_payment_id IS NOT NULL LIMIT 1")).rows[0];
		await assert.rejects(pool.query("UPDATE bookings SET razorpay_payment_id=$1 WHERE booking_id=$2",[existing.razorpay_payment_id,b.booking_id]),{code:"23505"});
		await assert.rejects(pool.query("INSERT INTO bookings(booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,price,payment_method) VALUES($1,$2,$3,$4,'2040-01-02','10:00','11:00','booked',100,'cod')",[randomUUID(),provider,customer,service]),{code:"23P01"});
	});
	await t.test("simultaneous COD bookings allocate only one interval",async()=>{
		const result=await Promise.all([book("10:00","cod",{date:"2040-01-03"}),book("10:00","cod",{date:"2040-01-03"})]);assert.deepEqual(result.map((r)=>r.statusCode).sort(),[201,409]);
	});
	await t.test("server rejects unavailable providers, hidden services and out-of-hours slots",async()=>{
		assert.equal((await book("03:00")).statusCode,409);
		assert.equal((await book("12:00","invented")).statusCode,400);
		await pool.query("UPDATE providers SET status='suspended' WHERE user_id=$1",[provider]);assert.equal((await book("12:00")).statusCode,409);
		await pool.query("UPDATE providers SET status='approved' WHERE user_id=$1",[provider]);
		await pool.query("UPDATE provider_services SET is_visible=FALSE WHERE provider_id=$1",[provider]);assert.equal((await book("12:00")).statusCode,409);
		await pool.query("UPDATE provider_services SET is_visible=TRUE WHERE provider_id=$1",[provider]);
		const created=await book("12:00","cod",{date:"2040-01-04",end_time:"12:01",price:1});assert.equal(created.statusCode,201);assert.equal(Number(created.data.booking.price),1200);assert.notEqual(created.data.booking.end_time,"12:01:00");
	});
	await t.test("webhooks require raw-body signatures; replay cannot resurrect refunded booking",async()=>{
		const b=(await pool.query("SELECT * FROM bookings WHERE payment_status='refunded' LIMIT 1")).rows[0];
		const payment=payments.get(b.razorpay_payment_id);payment.status="refunded";
		const body={event:"payment.captured",payload:{payment:{entity:{id:payment.id}}}},rawBody=Buffer.from(JSON.stringify(body));
		const bad=response();await controller.handleRazorpayWebhook({body,rawBody,headers:{"x-razorpay-signature":"mock"}},bad);assert.equal(bad.statusCode,400);
		const good=response();await controller.handleRazorpayWebhook({body,rawBody,headers:{"x-razorpay-signature":createHmac("sha256",process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex")}},good);assert.equal(good.statusCode,200);
		const saved=(await pool.query("SELECT status,payment_status FROM bookings WHERE booking_id=$1",[b.booking_id])).rows[0];assert.equal(saved.status,b.status);assert.equal(saved.payment_status,"refunded");
	});
	await t.test("pending and failed refunds never claim refunded; concurrent workers submit once",async()=>{
		const intent=(await pool.query("SELECT * FROM booking_refunds WHERE state='pending' LIMIT 1")).rows[0];
		const original=gateway.payments.refund;
		gateway.payments.refund=async(id,input)=>{const refund=await original(id,input);refund.status="pending";return refund;};
		const calls=refundCalls;await Promise.all([controller.paymentService.reconcileRefund(intent.id),controller.paymentService.reconcileRefund(intent.id)]);assert.equal(refundCalls,calls+1);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1",[intent.booking_id])).rows[0].payment_status,"refund_pending");
		refunds.find((r)=>r.receipt===intent.id).status="failed";await controller.paymentService.reconcileRefund(intent.id);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1",[intent.booking_id])).rows[0].payment_status,"refund_failed");assert.equal(refundCalls,calls+1);
		gateway.payments.refund=original;
	});
	await t.test("actual HTTP routes strip codes from every provider/admin response",async()=>{
		const express=require("express"),http=require("node:http"),jwt=require("jsonwebtoken");
		process.env.JWT_SECRET="isolated-http-secret";
		const app=express();app.use(express.json());app.use("/api/bookings",load("../routes/bookingRoutes.js",{"../config/db":stubDb,"../controllers/bookingController":controller}));
		const server=http.createServer(app);await new Promise((resolve)=>server.listen(0,"127.0.0.1",resolve));
		try {
			const b=(await pool.query("SELECT * FROM bookings WHERE payment_method='cod' AND status='pending' LIMIT 1")).rows[0];
			const request=async(user,route,method="GET",body)=>{
				signIn(user);
				const response=await fetch(`http://127.0.0.1:${server.address().port}/api/bookings/${route}`,{method,headers:{Authorization:`Bearer ${jwt.sign({...user,sid:`s-${user.id}`},process.env.JWT_SECRET,{expiresIn:"1h"})}`,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
				return {status:response.status,data:await response.json()};
			};
			const p={id:provider,role:"provider"},a={id:other,role:"admin"};
			for(const [user,route] of [[p,"provider/history/all"],[p,"provider/list"],[a,"admin/all"],[p,b.booking_id],[a,b.booking_id]]) {
				const result=await request(user,route);assert.equal(result.status,200);
				const rows=Array.isArray(result.data)?result.data:Array.isArray(result.data.data)?result.data.data:[result.data];
				for(const row of rows){assert.equal(row.otp,undefined);assert.equal(row.completion_otp,undefined);}
			}
			const status=await request(p,`${b.booking_id}/status`,"PUT",{status:"confirmed"});assert.equal(status.status,200);assert.equal(status.data.booking.otp,undefined);
			assert.equal((await request({id:other,role:"customer"},b.booking_id)).status,403);
			assert.match((await request(actor,b.booking_id)).data.otp,/^\d{4}$/);
		} finally { server.closeAllConnections();await new Promise((resolve)=>server.close(resolve)); }
	});
	await t.test("periodic reconciliation recovers missed callbacks and order failures create no fake booking",async()=>{
		const created=await book("14:00","online",{date:"2040-01-05"});assert.equal(created.statusCode,201);const b=created.data.booking;capture(b);
		await controller.paymentService.reconcile();
		assert.equal((await pool.query("SELECT status FROM bookings WHERE booking_id=$1",[b.booking_id])).rows[0].status,"booked");
		const count=Number((await pool.query("SELECT COUNT(*) FROM bookings")).rows[0].count), original=gateway.orders.create;
		gateway.orders.create=async()=>{throw new Error("Gateway unavailable");};
		const failed=await book("14:00","online",{date:"2040-01-06"});assert.ok(failed.statusCode>=500);gateway.orders.create=original;
		assert.equal(Number((await pool.query("SELECT COUNT(*) FROM bookings")).rows[0].count),count);
	});
	await t.test("signed webhook before browser confirmation and repeated events activate and notify once", async () => {
		const created = await book("10:00", "online", { date: "2040-02-01" });
		assert.equal(created.statusCode, 201);
		const b = created.data.booking, payment = capture(b);
		const body = { event: "payment.captured", payload: { payment: { entity: { id: payment.id } } } };
		const rawBody = Buffer.from(JSON.stringify(body));
		const webhook = () => controller.handleRazorpayWebhook({ body, rawBody, headers: {
			"x-razorpay-signature": createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex"),
		} }, response());
		assert.equal((await webhook()).statusCode, 200);
		const signature = createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${payment.order_id}|${payment.id}`).digest("hex");
		const callback = response();
		await controller.verifyPayment({ user: actor, body: { razorpay_order_id: payment.order_id,
			razorpay_payment_id: payment.id, razorpay_signature: signature } }, callback);
		assert.equal(callback.statusCode, 200);
		assert.equal(callback.data.already_paid, true);
		await Promise.all(Array.from({ length: 8 }, webhook));
		const saved = (await pool.query("SELECT status,payment_status FROM bookings WHERE booking_id=$1", [b.booking_id])).rows[0];
		assert.deepEqual(saved, { status: "booked", payment_status: "paid" });
		const outboxNotifs = await pool.query(
			"SELECT event_type, status, payload->>'userId' AS user_id FROM notification_outbox WHERE event_type='SEND_NOTIFICATION' AND payload->'notifData'->>'booking_id'=$1",
			[b.booking_id],
		);
		assert.equal(outboxNotifs.rows.length, 2);
		assert.ok(outboxNotifs.rows.every((row) => row.status === "pending"));
		assert.deepEqual(outboxNotifs.rows.map((r) => r.user_id).sort(), [customer, provider].sort());
		assert.equal((await pool.query("SELECT id FROM booking_refunds WHERE booking_id=$1", [b.booking_id])).rowCount, 0);
	});
	await t.test("hold expiring while finalization waits for a schedule lock cannot be resurrected", async () => {
		const created = await book("10:00", "online", { date: "2040-02-02" });
		assert.equal(created.statusCode, 201);
		const b = created.data.booking, payment = capture(b), blocker = await pool.connect();
		let pending;
		try {
			await blocker.query("BEGIN");
			await require("../utils/bookingLifecycle").lockSchedule(blocker, provider, "2040-02-02");
			await pool.query("UPDATE bookings SET hold_expires_at=clock_timestamp()+INTERVAL '2 seconds' WHERE booking_id=$1", [b.booking_id]);
			pending = controller.paymentService.finalize(payment.order_id, payment, actor);
			// Wait for an actual lock waiter, rather than assume timing from a sleep.
			const deadline = Date.now() + 1500;
			let waiting = false;
			while (!waiting && Date.now() < deadline) {
				waiting = (await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE 'SELECT pg_advisory_xact_lock%' LIMIT 1")).rowCount > 0;
				if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert.equal(waiting, true, "Finalizer must begin before expiry and wait for the held lock");
			assert.equal((await pool.query("SELECT hold_expires_at > clock_timestamp() AS valid FROM bookings WHERE booking_id=$1", [b.booking_id])).rows[0].valid, true);
			await blocker.query("SELECT pg_sleep(2.1)");
			await blocker.query("COMMIT");
			const result = await pending;
			assert.equal(result.late, true);
			assert.equal(result.booking.status, "expired");
			assert.equal(result.booking.payment_status, "refund_pending");
		} finally {
			await blocker.query("ROLLBACK").catch(() => {}); blocker.release();
			await pending?.catch(() => {});
		}
	});
	await t.test("hold expiring behind a chat-style booking row lock is checked after acquiring the row", async () => {
		const created = await book("10:00", "online", { date: "2040-02-04" });
		assert.equal(created.statusCode, 201);
		const b = created.data.booking, payment = capture(b), blocker = await pool.connect();
		let pending;
		try {
			await pool.query("UPDATE bookings SET hold_expires_at=clock_timestamp()+INTERVAL '2 seconds' WHERE booking_id=$1", [b.booking_id]);
			await blocker.query("BEGIN");
			await blocker.query("SELECT booking_id FROM bookings WHERE booking_id=$1 FOR UPDATE", [b.booking_id]);
			pending = controller.paymentService.finalize(payment.order_id, payment, actor);
			const deadline = Date.now() + 1500;
			let waiting = false;
			while (!waiting && Date.now() < deadline) {
				waiting = (await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT *, TO_CHAR(date%' LIMIT 1")).rowCount > 0;
				if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert.equal(waiting, true);
			assert.equal((await pool.query("SELECT hold_expires_at > clock_timestamp() AS valid FROM bookings WHERE booking_id=$1", [b.booking_id])).rows[0].valid, true);
			await blocker.query("SELECT pg_sleep(2.1)");
			await blocker.query("COMMIT");
			assert.equal((await pending).late, true);
		} finally {
			await blocker.query("ROLLBACK").catch(() => {}); blocker.release();
			await pending?.catch(() => {});
		}
	});
	await t.test("uncertain refund with no discoverable receipt is never blindly submitted again", async () => {
		const created = await book("10:00", "online", { date: "2040-02-03" });
		assert.equal(created.statusCode, 201);
		const b = created.data.booking, payment = capture(b);
		await pool.query("UPDATE bookings SET hold_expires_at=clock_timestamp()-INTERVAL '1 second' WHERE booking_id=$1", [b.booking_id]);
		await controller.paymentService.finalize(payment.order_id, payment);
		const intent = (await pool.query("SELECT * FROM booking_refunds WHERE booking_id=$1", [b.booking_id])).rows[0];
		const original = gateway.payments.refund;
		let attempted = 0;
		gateway.payments.refund = async () => { attempted++; throw new Error("Uncertain gateway timeout"); };
		try {
			await assert.rejects(controller.paymentService.reconcileRefund(intent.id));
			await controller.paymentService.reconcileRefund(intent.id);
			await controller.paymentService.reconcileRefund(intent.id);
			assert.equal(attempted, 1);
			assert.equal((await pool.query("SELECT state FROM booking_refunds WHERE id=$1", [intent.id])).rows[0].state, "unknown");
		} finally { gateway.payments.refund = original; }
	});
	const recover = async (booking) => {
		const res = response();
		await controller.resumeCheckout({ user: actor, params: { booking_id: booking.booking_id } }, res);
		return res;
	};
	const release = async (booking) => {
		const res = response();
		await controller.cancelUnpaidBooking({ user: actor, params: { booking_id: booking.booking_id } }, res);
		return res;
	};
	await t.test("same key concurrent create, lost HTTP response and conflicting payload", async () => {
		for (const method of ["online", "cod"]) {
			const key = randomUUID(), details = { date: method === "online" ? "2040-05-10" : "2040-05-11" };
			const before = orderSequence;
			const results = await Promise.all([book("10:00", method, details, key), book("10:00", method, details, key)]);
			const created = results.find((result) => result.statusCode === 201);
			assert.ok(created, JSON.stringify(results));
			const replayed = await book("10:00", method, details, key);
			assert.equal(replayed.statusCode, 200);
			assert.equal(replayed.data.booking.booking_id, created.data.booking.booking_id);
			assert.equal(replayed.data.razorpay_order, null);
			assert.equal((await book("10:00", method, { ...details, address: "Different booking address" }, key)).statusCode, 409);
			assert.equal(orderSequence - before, method === "online" ? 1 : 0);
		}
		const details = { date: "2040-05-12" };
		assert.equal((await book("10:00", "online", { ...details, idempotency_key: "wrong-channel" }, randomUUID())).statusCode, 400);
		assert.equal((await book("10:00", "cod", details, "bad key")).statusCode, 400);
	});
	await t.test("lost Razorpay order response recovers by the original receipt", async () => {
		const original = gateway.orders.create, key = randomUUID(), details = { date: "2040-05-13" };
		const before = orderSequence;
		gateway.orders.create = async (options) => { await original(options); throw new Error("Response lost"); };
		try { assert.equal((await book("10:00", "online", details, key)).statusCode, 503); }
		finally { gateway.orders.create = original; }
		const resumed = await book("10:00", "online", details, key);
		assert.equal(resumed.statusCode, 201);
		assert.equal(resumed.data.razorpay_order, null);
		assert.equal((await recover(resumed.data.booking)).data.can_pay, true);
		assert.equal(orderSequence - before, 1);
	});
	await t.test("gateway-aware recovery and cancellation distinguish capture, failure and uncertainty", async () => {
		const created = await book("10:00", "online", { date: "2040-05-14" });
		const booking = created.data.booking;
		const attempt = { ...capture(booking), status: "authorized", captured: false };
		payments.set(attempt.id, attempt);
		assert.equal((await recover(booking)).data.code, "PAYMENT_CHECK_PENDING");
		assert.equal((await release(booking)).data.code, "PAYMENT_CHECK_PENDING");
		payments.set(attempt.id, { ...attempt, status: "failed" });
		assert.equal((await recover(booking)).data.razorpay_order, booking.razorpay_order_id);
		const original = gateway.orders.fetch;
		gateway.orders.fetch = async () => { throw new Error("Gateway unavailable"); };
		try {
			assert.equal((await recover(booking)).data.code, "PAYMENT_CHECK_PENDING");
			assert.equal((await release(booking)).data.code, "PAYMENT_CHECK_PENDING");
		} finally { gateway.orders.fetch = original; }
		const payment = capture(booking);
		const results = await Promise.all([recover(booking), controller.paymentService.finalize(payment.order_id, payment)]);
		assert.equal(results[0].data.code, "PAYMENT_CONFIRMED");
		assert.equal((await recover(booking)).data.code, "PAYMENT_CONFIRMED");
		assert.equal((await release(booking)).statusCode, 409);
		const extra = capture(booking);
		await Promise.all([controller.paymentService.finalize(extra.order_id, extra), controller.paymentService.finalize(extra.order_id, extra)]);
		const refund = (await pool.query("SELECT * FROM booking_refunds WHERE payment_id=$1", [extra.id])).rows;
		assert.equal(refund.length, 1);
		await controller.paymentService.reconcileRefund(refund[0].id);
		const saved = (await pool.query("SELECT * FROM bookings WHERE booking_id=$1", [booking.booking_id])).rows[0];
		assert.equal(saved.payment_status, "paid");
		assert.equal(saved.razorpay_payment_id, payment.id);
	});
	await t.test("release commits cancellation, and previous-hold captures cannot activate a renewed hold", async () => {
		const cancelled = (await book("10:00", "online", { date: "2040-05-15" })).data.booking;
		assert.equal((await release(cancelled)).data.booking.status, "cancelled");
		const late = await controller.paymentService.finalize(cancelled.razorpay_order_id, capture(cancelled));
		assert.equal(late.booking.payment_status, "refund_pending");
		assert.equal(late.booking.status, "cancelled");

		const expired = (await book("10:00", "online", { date: "2040-05-16" })).data.booking;
		await pool.query("UPDATE bookings SET hold_expires_at=NOW()-INTERVAL '1 minute' WHERE booking_id=$1", [expired.booking_id]);
		const renewed = await recover(expired);
		assert.equal(renewed.data.slot_renewed, true, JSON.stringify(renewed.data));
		assert.equal(renewed.data.razorpay_order, expired.razorpay_order_id);
		const old = { ...capture(expired), created_at: Math.floor(Date.now() / 1000) - 60 };
		assert.equal((await controller.paymentService.finalize(old.order_id, old)).late, true);
	});
	await t.test("reconciliation lease excludes a second worker and failed checks preserve last successful check", async () => {
		const booking = (await book("10:00", "online", { date: "2040-05-17" })).data.booking;
		const original = gateway.orders.fetch;
		let entered, unblock;
		const ready = new Promise((resolve) => { entered = resolve; });
		const blocked = new Promise((resolve) => { unblock = resolve; });
		gateway.orders.fetch = async (id) => {
			if (id !== booking.razorpay_order_id) return original(id);
			entered();
			await blocked;
			throw new Error("Gateway timeout");
		};
		const first = controller.paymentService.reconcile();
		try {
			await ready;
			assert.deepEqual(await controller.paymentService.reconcile(), { skipped: true });
		} finally {
			unblock();
			await first;
			gateway.orders.fetch = original;
		}
		const saved = (await pool.query("SELECT * FROM bookings WHERE booking_id=$1", [booking.booking_id])).rows[0];
		assert.equal(saved.last_payment_check_at, null);
		assert.equal(saved.payment_check_failures, 1);
		assert.ok(saved.next_payment_check_at > new Date());
	});

	await t.test("HTTP contention evidence: 50 COD and 50 online requests each reserve only one slot", async () => {
		const express = require("express"), http = require("node:http"), jwt = require("jsonwebtoken");
		process.env.JWT_SECRET = "isolated-evidence-secret";
		const app = express(); app.use(express.json());
		app.use("/api/bookings", load("../routes/bookingRoutes.js", {
			"../config/db": stubDb, "../controllers/bookingController": controller,
			"../middleware/rateLimiter": { bookingLimiter: (req, res, next) => next() },
		}));
		const server = http.createServer(app);
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		const rounds = [];
		signIn(actor);
		try {
			for (const [method, date] of [["cod", "2040-03-01"], ["online", "2040-03-02"]]) {
				const start = performance.now();
				const outcomes = await Promise.all(Array.from({ length: 50 }, async () => {
					const began = performance.now();
					const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/bookings`, {
						method: "POST", signal: AbortSignal.timeout(30000),
						headers: { Authorization: `Bearer ${jwt.sign(actor, process.env.JWT_SECRET)}`, "Content-Type": "application/json" },
						body: JSON.stringify({ provider_id: provider, service_id: service, date, start_time: "10:00", address: "Synthetic contention fixture", payment_method: method,latitude:12,longitude:77 }),
					});
					await reply.json();
					return { status: reply.status, ms: performance.now() - began };
				}));
				const committed = Number((await pool.query("SELECT COUNT(*) FROM bookings WHERE provider_id=$1 AND date=$2", [provider, date])).rows[0].count);
				const accepted = outcomes.filter((r) => r.status === 201).length;
				const rejected = outcomes.filter((r) => r.status === 409).length;
				const errors = outcomes.filter((r) => ![201, 409].includes(r.status)).length;
				const timings = outcomes.map((r) => r.ms).sort((a, b) => a - b);
				rounds.push({ method, requests: 50, accepted, rejected, errors, committed,
					elapsedMs: Math.round(performance.now() - start), p50Ms: Math.round(timings[24]), p95Ms: Math.round(timings[47]) });
				assert.deepEqual({ accepted, rejected, errors, committed }, { accepted: 1, rejected: 49, errors: 0, committed: 1 });
			}
			const report = { measuredAt: new Date().toISOString(), node: process.version,
				postgres: (await pool.query("SHOW server_version")).rows[0].server_version, poolMax: 10,
				conditions: "Loopback HTTP; actual JWT middleware, routes, controllers and PostgreSQL. Synthetic provider, 1200 INR service, one slot per round. Redis admission lock, rate limiter, gateway and notification delivery stubbed. This verifies DB contention correctness, not production throughput.", rounds };
			console.log("CONTENTION_REPORT " + JSON.stringify(report));
			if (process.env.TASKGENIE_EVIDENCE_DIR) {
				fs.mkdirSync(process.env.TASKGENIE_EVIDENCE_DIR, { recursive: true });
				fs.writeFileSync(path.join(process.env.TASKGENIE_EVIDENCE_DIR, "concurrency.json"), JSON.stringify(report, null, 2) + "\n");
			}
		} finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
	});
	await t.test("provider replacement uses actual booking transactions and the existing verified refund", async (t) => {
		const replacement = randomUUID();
		const hidden = randomUUID();
		const distant = randomUUID();
		for (const [id, visible, lng] of [[replacement, true, 77], [hidden, false, 77], [distant, true, 80]]) {
			await pool.query("INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,'Replacement fixture',$2,'unused','provider',$3,12,$4)",
				[id, `${id}@example.com`, `SRV${id.replaceAll("-", "").slice(0,20).toUpperCase()}`, lng]);
			await pool.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [id]);
			await pool.query("INSERT INTO provider_services(provider_id,service_id,price,is_visible) VALUES($1,$2,1300,$3)", [id, service, visible]);
			await pool.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) SELECT $1,day,'08:00','20:00' FROM generate_series(0,6) day", [id]);
		}
		let failNotice = false;
		const recovery = load("../controllers/bookingReplacementController.js", {
			"../config/db": stubDb, "../services/bookingSchedule": schedule,
			"../utils/notificationService": { async sendNotification() { if (failNotice) throw new Error("fixture notification failed"); }, emitNotification() {} },
		});
		const providerActor = { id: provider, role: "provider" };
		const secondActor = { id: other, role: "customer" };
		async function invoke(handler, user, id, body = {}, query = {}) {
			const res = response();
			await handler({ user, params: { booking_id: id }, body, query }, res);
			return res;
		}
		const status = (b, status, user = providerActor, reason) => invoke(controller.updateBookingStatus, user, b.booking_id,
			{ status, cancellation_reason: reason });
		async function cancel(b, user = providerActor) {
			const res = await status(b, "cancelled", user, "Scheduling conflict");
			assert.equal(res.statusCode, 200, JSON.stringify(res.data));
			return res.data.booking;
		}
		async function original(date, time = "10:30") {
			const res = await book(time, "cod", { date });
			assert.equal(res.statusCode, 201, JSON.stringify(res.data));
			const b = res.data.booking;
			assert.equal((await status(b, "confirmed")).statusCode, 200);
			assert.equal((await cancel(b)).replacement_offered, true);
			return b;
		}
		const discover = (b, user = actor, date) => invoke(recovery.replacementOptions, user, b.booking_id, {}, { date });
		const confirm = (b, date, extra = {}, user = actor) => invoke(recovery.confirmReplacement, user, b.booking_id,
			{ provider_id: replacement, date, start_time: "10:30", approved_price_paise: 130000, ...extra });

		await t.test("only the owner can recover an eligible cancellation, and discovery preserves an off-grid time", async () => {
			const date = "2040-10-01";
			const pending = (await book("08:00", "cod", { date })).data.booking;
			assert.equal((await cancel(pending)).replacement_offered, false);
			assert.equal((await discover(pending)).statusCode, 404);
			const customerCancelled = (await book("08:00", "cod", { date })).data.booking;
			await status(customerCancelled, "confirmed");
			assert.equal((await cancel(customerCancelled, actor)).replacement_offered, false);

			const b = await original(date);
			const options = await discover(b);
			assert.equal(options.statusCode, 200, JSON.stringify(options.data));
			assert.equal(options.data.original.cancellation_reason, "Scheduling conflict");
			assert.equal(options.data.original.price_paise, 120000);
			assert.deepEqual(options.data.options.map(p => [p.provider_id, p.price_paise]), [[replacement, 130000]]);
			assert.ok(options.data.options[0].slots.some(s => s.start === "10:30" && s.same_time));
			assert.equal((await discover(b, secondActor)).statusCode, 404);
			assert.equal((await confirm(b, date, {}, secondActor)).statusCode, 404);
			assert.equal((await confirm(b, date, { provider_id: provider })).statusCode, 409);
			assert.equal((await confirm(b, date, { approved_price_paise: undefined })).statusCode, 400);
			assert.equal((await confirm(b, date, { approved_price_paise: 120000 })).statusCode, 409);
			const list = await invoke(recovery.listReplacements, actor);
			assert.deepEqual(list.data.items.map(item => item.booking_id), [b.booking_id]);
		});

		await t.test("rechecks changed schedules, handles empty results, rolls back failure and links exactly one replacement", async () => {
			const date = "2040-10-02";
			const b = await original(date);
			assert.equal((await discover(b)).data.options.length, 1);
			await pool.query("INSERT INTO provider_date_exceptions(provider_id,date,is_available) VALUES($1,$2,false)", [replacement, date]);
			assert.equal((await confirm(b, date)).statusCode, 409);
			assert.deepEqual((await discover(b)).data.options, []);
			const alternate = "2040-10-03";
			assert.ok((await discover(b, actor, alternate)).data.options[0].slots.some(s => !s.same_time));
			failNotice = true;
			try { assert.equal((await confirm(b, alternate)).statusCode, 500); } finally { failNotice = false; }
			assert.equal((await pool.query("SELECT 1 FROM bookings WHERE replaces_booking_id=$1", [b.booking_id])).rowCount, 0);
			const attempts = await Promise.all([confirm(b, alternate), confirm(b, alternate), status(b, "cancelled")]);
			assert.deepEqual(attempts.map(res => res.statusCode).sort(), [200, 201, 409]);
			assert.equal(attempts[0].data.original.replacement_id, attempts[1].data.original.replacement_id);
			const { rows: [created] } = await pool.query("SELECT * FROM bookings WHERE replaces_booking_id=$1", [b.booking_id]);
			assert.equal(created.status, "pending");
			assert.equal(created.payment_method, "cod");
			assert.equal(created.razorpay_order_id, null);
			assert.notEqual(created.otp, created.completion_otp);
			assert.equal((await discover(b)).data.original.replacement_id, created.booking_id);
		});

		await t.test("two customers cannot reserve the same replacement slot", async () => {
			const date = "2040-10-04";
			const first = await original(date, "08:00");
			const second = await original(date, "16:00");
			await pool.query("UPDATE bookings SET user_id=$1 WHERE booking_id=$2", [other, second.booking_id]);
			const outcomes = await Promise.all([confirm(first, date), confirm(second, date, {}, secondActor)]);
			assert.deepEqual(outcomes.map(res => res.statusCode).sort(), [201, 409]);
			assert.equal((await pool.query("SELECT 1 FROM bookings WHERE provider_id=$1 AND date=$2", [replacement, date])).rowCount, 1);
		});

		await t.test("prepaid cancellations wait for a verified full refund and never transfer or submit a payment", async () => {
			const date = "2040-10-05";
			const b = (await book("10:30", "online", { date })).data.booking;
			const payment = capture(b);
			await controller.paymentService.finalize(b.razorpay_order_id, payment, actor);
			const cancelled = await cancel(b);
			assert.equal(cancelled.payment_status, "refund_pending");
			assert.match((await discover(b)).data.payment_block, /full refund/);
			assert.equal((await confirm(b, date)).statusCode, 409);
			const { rows: [intent] } = await pool.query("SELECT id FROM booking_refunds WHERE booking_id=$1", [b.booking_id]);
			const calls = refundCalls;
			await controller.paymentService.reconcileRefund(intent.id);
			assert.equal(refundCalls, calls + 1);
			assert.equal((await discover(b)).data.payment_block, null);
			assert.equal((await confirm(b, date)).statusCode, 201);
			assert.equal(refundCalls, calls + 1);
			const { rows: [created] } = await pool.query("SELECT payment_method,payment_status,razorpay_payment_id FROM bookings WHERE replaces_booking_id=$1", [b.booking_id]);
			assert.deepEqual(created, { payment_method: "cod", payment_status: "pending", razorpay_payment_id: null });
			assert.equal((await pool.query("SELECT 1 FROM booking_refunds WHERE booking_id=$1", [b.booking_id])).rowCount, 1);
		});

		await t.test("decline and later provider cancellation both reopen recovery without replaying failed providers", async () => {
			const date = "2040-10-06";
			const b = await original(date);
			const first = (await confirm(b, date)).data.original.replacement_id;
			const declined = await cancel({ booking_id: first }, { role: "provider", id: replacement });
			assert.equal(declined.replacement_offered, true);
			assert.equal((await discover(b)).data.original.replacement_can_retry, true);
			assert.deepEqual((await discover(declined)).data.options, []);
			assert.equal((await confirm(declined, date)).statusCode, 409);
			assert.equal((await confirm(declined, date, { provider_id: provider })).statusCode, 409);

			await pool.query("UPDATE provider_services SET is_visible=true WHERE provider_id=$1 AND service_id=$2", [hidden, service]);
			assert.deepEqual((await discover(declined)).data.options.map(p => p.provider_id), [hidden]);
			const retries = await Promise.all([
				confirm(declined, date, { provider_id: hidden }),
				confirm(declined, date, { provider_id: hidden }),
			]);
			assert.deepEqual(retries.map(r => r.statusCode).sort(), [200, 201]);
			const second = retries[0].data.original.replacement_id;
			assert.equal(retries[1].data.original.replacement_id, second);
			const nextProvider = { role: "provider", id: hidden };
			assert.equal((await status({ booking_id: second }, "confirmed", nextProvider)).statusCode, 200);
			assert.equal((await discover(declined)).data.original.replacement_status, "confirmed");
			const cancelled = await cancel({ booking_id: second }, nextProvider);
			assert.equal(cancelled.replacement_offered, true);
			assert.equal((await discover(declined)).data.original.replacement_can_retry, true);
			assert.deepEqual((await discover(cancelled)).data.options, []);
			assert.equal((await confirm(b, date, { provider_id: hidden })).data.original.replacement_id, first);
			assert.equal((await pool.query("SELECT count(*)::int AS n FROM bookings WHERE replaces_booking_id=ANY($1)", [[b.booking_id, first, second]])).rows[0].n, 2);
		});
	});

	await t.test("dispute webhooks: deduplication, concurrency, and out-of-order handling", async () => {
		const sign = (raw) => createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest("hex");
		const sendHook = async (body, eventId) => {
			const rawBody = Buffer.from(JSON.stringify(body));
			const res = response();
			const headers = { "x-razorpay-signature": sign(rawBody) };
			if (eventId) headers["x-razorpay-event-id"] = eventId;
			await controller.handleRazorpayWebhook({ body, rawBody, headers }, res);
			return res;
		};

		// 1. Concurrent & duplicate dispute.created + dispute.won + stale out-of-order created
		const b1 = (await book("10:00", "online", { date: "2040-11-01" })).data.booking;
		const pay1 = capture(b1);
		await controller.paymentService.finalize(pay1.order_id, pay1, actor);

		const dispId1 = `disp_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
		const createdBody1 = {
			event: "payment.dispute.created",
			created_at: 2000,
			payload: { dispute: { entity: { id: dispId1, payment_id: pay1.id, amount: 120000, currency: "INR", reason_code: "fraud", status: "open" } } },
		};
		const dupEventId = `evt_${randomUUID().replaceAll("-", "")}`;
		const concCreated = await Promise.all(Array.from({ length: 4 }, () => sendHook(createdBody1, dupEventId)));
		assert.ok(concCreated.every((r) => r.statusCode === 200));
		assert.equal(concCreated.filter((r) => !r.data.duplicate).length, 1);
		assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM disputes WHERE gateway_dispute_id=$1", [dispId1])).rows[0].n, 1);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1", [b1.booking_id])).rows[0].payment_status, "disputed");

		// Conflicting payload with same event-id returns 409
		const conflictRes = await sendHook({ ...createdBody1, created_at: 2001 }, dupEventId);
		assert.equal(conflictRes.statusCode, 409);

		// Won restores paid
		const wonRes = await sendHook({
			event: "payment.dispute.won",
			created_at: 2050,
			payload: { dispute: { entity: { id: dispId1, payment_id: pay1.id, amount: 120000, currency: "INR", status: "won" } } },
		}, `evt_won_${randomUUID()}`);
		assert.equal(wonRes.statusCode, 200);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1", [b1.booking_id])).rows[0].payment_status, "paid");
		assert.equal((await pool.query("SELECT status FROM disputes WHERE gateway_dispute_id=$1", [dispId1])).rows[0].status, "rejected");

		// Out-of-order late created after won must NOT reopen dispute or set payment_status back to disputed
		const lateCreatedKey = `evt_late_${randomUUID()}`;
		const lateCreatedRes = await sendHook(createdBody1, lateCreatedKey);
		assert.equal(lateCreatedRes.statusCode, 200);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1", [b1.booking_id])).rows[0].payment_status, "paid");
		assert.equal((await pool.query("SELECT status FROM disputes WHERE gateway_dispute_id=$1", [dispId1])).rows[0].status, "rejected");
		assert.equal((await pool.query("SELECT outcome FROM payment_webhook_events WHERE event_key=$1", [`rzp:${lateCreatedKey}`])).rows[0].outcome, "ignored_out_of_order");

		// 2. Out-of-order lost arriving before created, followed by out-of-order won
		const b2 = (await book("10:00", "online", { date: "2040-11-02" })).data.booking;
		const pay2 = capture(b2);
		await controller.paymentService.finalize(pay2.order_id, pay2, actor);
		const dispId2 = `disp_${randomUUID().replaceAll("-", "").slice(0, 14)}`;

		const lostFirst = await sendHook({
			event: "payment.dispute.lost",
			created_at: 3000,
			payload: { dispute: { entity: { id: dispId2, payment_id: pay2.id, amount: 120000, currency: "INR", status: "lost" } } },
		}, `evt_lost_${randomUUID()}`);
		assert.equal(lostFirst.statusCode, 200);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1", [b2.booking_id])).rows[0].payment_status, "chargeback_lost");
		assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM booking_refunds WHERE booking_id=$1", [b2.booking_id])).rows[0].n, 0);
		assert.equal((await pool.query("SELECT status FROM disputes WHERE gateway_dispute_id=$1", [dispId2])).rows[0].status, "resolved");

		const wonAfterLostKey = `evt_won_stale_${randomUUID()}`;
		await sendHook({
			event: "payment.dispute.won",
			created_at: 2900,
			payload: { dispute: { entity: { id: dispId2, payment_id: pay2.id, amount: 120000, currency: "INR", status: "won" } } },
		}, wonAfterLostKey);
		assert.equal((await pool.query("SELECT payment_status FROM bookings WHERE booking_id=$1", [b2.booking_id])).rows[0].payment_status, "chargeback_lost");
		assert.equal((await pool.query("SELECT outcome FROM payment_webhook_events WHERE event_key=$1", [`rzp:${wonAfterLostKey}`])).rows[0].outcome, "ignored_out_of_order");
	});

	await t.test("idempotent SEND_NOTIFICATION delivery prevents duplicate rows and sockets on retry", async () => {
		const emitted = [];
		const notifSvc = load("../utils/notificationService.js", {
			"../config/db": stubDb,
			"./socket": { emitToUser: (uid, ev, payload) => emitted.push({ uid, ev, payload }) },
		});
		const outboxId = randomUUID();
		const first = await notifSvc.sendNotification({
			userId: customer,
			title: "Retry Safe",
			message: "Single notification",
			type: "booking_status",
			data: { test: true },
			outboxId,
		});
		const second = await notifSvc.sendNotification({
			userId: customer,
			title: "Retry Safe",
			message: "Single notification",
			type: "booking_status",
			data: { test: true },
			outboxId,
		});
		assert.equal(first.id, second.id);
		assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM notifications WHERE outbox_id=$1", [outboxId])).rows[0].n, 1);
		assert.equal(emitted.length, 1);
	});

	await t.test("financial ledger: lifecycle, commission snapshots, partial refunds, COD memo, and chargebacks", async () => {
		const ledger = require("../services/financialLedger");
		const ledgerProvider = randomUUID();
		await pool.query(
			"INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,'Ledger Prov',$2,'unused','provider',$3,12,77)",
			[ledgerProvider, `${ledgerProvider}@example.com`, `SRV${ledgerProvider.replaceAll("-", "").slice(0, 20).toUpperCase()}`],
		);
		await pool.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [ledgerProvider]);
		await pool.query("INSERT INTO provider_services(provider_id,service_id,price) VALUES($1,$2,1000)", [ledgerProvider, service]);
		for (let day = 0; day < 7; day++) {
			await pool.query("INSERT INTO provider_master_availability(provider_id,day_of_week,start_time,end_time) VALUES($1,$2,'08:00','20:00')", [ledgerProvider, day]);
		}

		// 1. Create online booking while commission is 15%, then change global rate to 25% before completion.
		const bookId1 = randomUUID();
		await pool.query(
			`INSERT INTO bookings (booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,address,price,payment_method,payment_status,razorpay_order_id,otp,completion_otp,latitude,longitude,hold_expires_at)
			 VALUES ($1,$2,$3,$4,'2020-03-10','09:00','10:00','pending','Addr',1000,'online','pending','order_l1','1111','2222',12,77,clock_timestamp()+INTERVAL '5 minutes')`,
			[bookId1, ledgerProvider, customer, service],
		);
		const client1 = await pool.connect();
		try {
			await client1.query("BEGIN");
			await ledger.ensureBookingSnapshot(client1, {
				booking_id: bookId1,
				provider_id: ledgerProvider,
				payment_method: "online",
				price: 1000,
			}, { grossPaise: 100000n });
			await client1.query("COMMIT");
		} finally {
			client1.release();
		}

		try {
			await pool.query("UPDATE platform_settings SET value = '{\"percentage\": 25, \"min_fee\": 50}'::jsonb WHERE key = 'commission_rate'");
			payments.set("pay_l1", { id: "pay_l1", order_id: "order_l1", amount: 100000, currency: "INR", status: "captured", captured: true });
			await controller.paymentService.finalize("order_l1", payments.get("pay_l1"), { role: "customer", id: customer });

			let summary = await ledger.getProviderLedgerSummary(pool, ledgerProvider);
			assert.equal(summary.pending_funds_paise, 100000);
			assert.equal(summary.available_balance_paise, 0);

			const startRes = response();
			await controller.updateBookingStatus({
				params: { booking_id: bookId1 },
				user: { role: "provider", id: ledgerProvider },
				body: { status: "in_progress", otp: "1111" },
			}, startRes);
			assert.equal(startRes.statusCode, 200, JSON.stringify(startRes.data));

			const compRes = response();
			await controller.updateBookingStatus({
				params: { booking_id: bookId1 },
				user: { role: "provider", id: ledgerProvider },
				body: { status: "completed", completion_otp: "2222" },
			}, compRes);
			assert.equal(compRes.statusCode, 200, JSON.stringify(compRes.data));

			// Verify snapshotted 15% commission (15000 paise) was used, NOT changed 25% rate!
			summary = await ledger.getProviderLedgerSummary(pool, ledgerProvider);
			assert.equal(summary.pending_funds_paise, 0);
			assert.equal(summary.gross_earnings_paise, 100000);
			assert.equal(summary.commission_deducted_paise, 15000);
			assert.equal(summary.available_balance_paise, 85000);
			assert.equal(summary.net_earnings_paise, 85000);

			// 2. Two partial refunds post-completion (40000 + 60000 paise) reverse exact 15000 paise commission.
			const rRow1 = (await pool.query(
				"INSERT INTO booking_refunds (booking_id, payment_id, amount_paise, request_key, state) VALUES ($1,$2,$3,$4,'pending') RETURNING *",
				[bookId1, "pay_l1", 40000, "part1"],
			)).rows[0];
			refunds.push({ id: "rfnd_l1a", payment_id: "pay_l1", amount: 40000, receipt: rRow1.id, status: "processed" });
			await controller.paymentService.reconcileRefund(rRow1.id);

			const rRow2 = (await pool.query(
				"INSERT INTO booking_refunds (booking_id, payment_id, amount_paise, request_key, state) VALUES ($1,$2,$3,$4,'pending') RETURNING *",
				[bookId1, "pay_l1", 60000, "part2"],
			)).rows[0];
			refunds.push({ id: "rfnd_l1b", payment_id: "pay_l1", amount: 60000, receipt: rRow2.id, status: "processed" });
			await controller.paymentService.reconcileRefund(rRow2.id);

			summary = await ledger.getProviderLedgerSummary(pool, ledgerProvider);
			assert.equal(summary.commission_deducted_paise, 0);
			assert.equal(summary.refunds_deducted_paise, 100000);
			assert.equal(summary.net_earnings_paise, 0);
			assert.equal(summary.available_balance_paise, 0);

			// 3. COD completed job -> cod_memo must stay separate from available_balance!
			await pool.query("UPDATE platform_settings SET value = '{\"percentage\": 15, \"min_fee\": 50}'::jsonb WHERE key = 'commission_rate'");
			const codId = randomUUID();
			await pool.query(
				`INSERT INTO bookings (booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,address,price,payment_method,payment_status,otp,completion_otp,latitude,longitude)
				 VALUES ($1,$2,$3,$4,'2020-03-11','09:00','10:00','in_progress','Addr',1000,'cod','pending','1111','3333',12,77)`,
				[codId, ledgerProvider, customer, service],
			);
			const codComp = response();
			await controller.updateBookingStatus({
				params: { booking_id: codId },
				user: { role: "provider", id: ledgerProvider },
				body: { status: "completed", completion_otp: "3333" },
			}, codComp);
			assert.equal(codComp.statusCode, 200, JSON.stringify(codComp.data));

			summary = await ledger.getProviderLedgerSummary(pool, ledgerProvider);
			assert.equal(summary.cod_gross_earnings_paise, 100000);
			assert.equal(summary.cod_commission_owed_paise, 15000);
			assert.equal(summary.available_balance_paise, 0);
		} finally {
			await pool.query("UPDATE platform_settings SET value = '{\"percentage\": 15, \"min_fee\": 50}'::jsonb WHERE key = 'commission_rate'");
		}
	});

	await t.test("financial ledger: concurrent settlement vs refund/dispute race and simulated reversal", async () => {
		const ledger = require("../services/financialLedger");
		const provA = randomUUID();
		const adminUser = randomUUID();
		await pool.query(
			"INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,'Prov A',$2,'unused','provider',$3,12,77),($4,'Admin',$5,'unused','customer',$6,12,77)",
			[
				provA, `${provA}@example.com`, `SRV${provA.replaceAll("-", "").slice(0, 20).toUpperCase()}`,
				adminUser, `${adminUser}@example.com`, `CUS${adminUser.replaceAll("-", "").slice(0, 20).toUpperCase()}`,
			],
		);
		await pool.query("INSERT INTO providers(user_id,status) VALUES($1,'approved')", [provA]);

		// Seed two completed online bookings of 1000 each -> total available = 85000 + 85000 = 170000 paise.
		const b1 = randomUUID(), b2 = randomUUID();
		for (const [bid, oid, pid] of [[b1, "order_c1", "pay_c1"], [b2, "order_c2", "pay_c2"]]) {
			await pool.query(
				`INSERT INTO bookings (booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,address,price,payment_method,payment_status,razorpay_order_id,razorpay_payment_id,otp,completion_otp,latitude,longitude)
				 VALUES ($1,$2,$3,$4,'2027-04-01','10:00','11:00','in_progress','Addr',1000,'online','paid',$5,$6,'1111','4444',12,77)`,
				[bid, provA, customer, service, oid, pid],
			);
			const c = await pool.connect();
			try {
				await c.query("BEGIN");
				await ledger.ensureBookingSnapshot(c, { booking_id: bid, provider_id: provA, payment_method: "online", price: 1000 }, { grossPaise: 100000n });
				await ledger.recordOnlineCapture(c, { booking_id: bid, provider_id: provA, payment_method: "online", price: 1000, razorpay_payment_id: pid });
				await c.query("UPDATE bookings SET status='completed', updated_at=NOW() WHERE booking_id=$1", [bid]);
				await ledger.recordBookingCompletion(c, { booking_id: bid, provider_id: provA, payment_method: "online", price: 1000, razorpay_payment_id: pid, status: "completed" });
				await c.query("COMMIT");
			} finally {
				c.release();
			}
		}

		// Launch concurrent settlement of ALL 170000 paise AND a post-completion dispute created webhook on b1 simultaneously!
		const sendDispute = async (evId, evName) => {
			const payloadObj = {
				event: evName,
				created_at: 4000,
				payload: { dispute: { entity: { id: "disp_race_1", payment_id: "pay_c1", amount: 100000, currency: "INR", status: "open" } } },
			};
			const rawBody = Buffer.from(JSON.stringify(payloadObj));
			const sig = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex");
			const hookRes = response();
			await controller.handleRazorpayWebhook({ body: payloadObj, headers: { "x-razorpay-event-id": evId, "x-razorpay-signature": sig }, rawBody }, hookRes);
			assert.equal(hookRes.statusCode, 200);
			return hookRes;
		};

		// Also prepare a refund intent on b2 so we race settlement vs dispute vs refund cleanly!
		const refRaceRow = (await pool.query(
			"INSERT INTO booking_refunds (booking_id, payment_id, amount_paise, request_key, state) VALUES ($1,'pay_c2',50000,'race-ref','pending') RETURNING *",
			[b2],
		)).rows[0];
		refunds.push({ id: "rfnd_race_2", payment_id: "pay_c2", amount: 50000, receipt: refRaceRow.id, status: "processed" });
		const [settleOutcome, disputeOutcome, refundOutcome] = await Promise.allSettled([
			ledger.createSimulatedSettlement(pool, {
				providerId: provA,
				amountPaise: 170000n,
				idempotencyKey: "race-settle-all",
				adminUserId: adminUser,
			}),
			sendDispute("ev-race-1", "payment.dispute.created"),
			controller.paymentService.reconcileRefund(refRaceRow.id),
		]);

		// Both dispute and refund MUST succeed cleanly without PostgreSQL deadlocks (40P01)!
		assert.equal(disputeOutcome.status, "fulfilled", disputeOutcome.reason?.stack || String(disputeOutcome.reason));
		assert.equal(refundOutcome.status, "fulfilled", refundOutcome.reason?.stack || String(refundOutcome.reason));
		const balAfterRace = await ledger.getProviderLedgerSummary(pool, provA);
		assert.equal(balAfterRace.disputed_funds_paise, 85000);
		// Refund of 50000 paise reverses 7500 commission -> net refund impact = -42500 paise.
		assert.equal(balAfterRace.refunds_deducted_paise, 50000);

		if (settleOutcome.status === "fulfilled") {
			// Settlement won first -> dispute (-85000) + partial refund (-42500) = -127500 legitimate negative balance!
			assert.equal(balAfterRace.available_balance_paise, -127500);
			assert.equal(balAfterRace.settled_total_paise, 170000);
			// Further settlements MUST fail on negative balance!
			await assert.rejects(
				() => ledger.createSimulatedSettlement(pool, {
					providerId: provA,
					amountPaise: 100n,
					idempotencyKey: "blocked-negative",
					adminUserId: adminUser,
				}),
				(err) => err.status === 409 && err.code === "INSUFFICIENT_AVAILABLE_BALANCE",
			);
			// Dispute lost converts disputed_hold -> chargeback_loss WITHOUT double deduction from available_balance!
			await sendDispute("ev-race-2", "payment.dispute.lost");
			const balAfterLoss = await ledger.getProviderLedgerSummary(pool, provA);
			assert.equal(balAfterLoss.disputed_funds_paise, 0);
			assert.equal(balAfterLoss.available_balance_paise, -127500);
			assert.equal(balAfterLoss.chargebacks_deducted_paise, 85000);

			// Reverse the simulated settlement -> compensating credit restores balance to +42500 (170000 - 85000 loss - 42500 refund).
			const rev = await ledger.reverseSimulatedSettlement(pool, {
				settlementId: settleOutcome.value.settlement.id,
				adminUserId: adminUser,
				reason: "Post-dispute reversal",
			});
			assert.equal(rev.settlement.status, "reversed");
			const balAfterRev = await ledger.getProviderLedgerSummary(pool, provA);
			assert.equal(balAfterRev.settled_total_paise, 0);
			assert.equal(balAfterRev.available_balance_paise, 42500);
		} else {
			assert.equal(settleOutcome.reason.code, "INSUFFICIENT_AVAILABLE_BALANCE");
			assert.equal(balAfterRace.available_balance_paise, 42500);
		}
	});

	await t.test("financial ledger: migration handles legacy completed vs active/refunded/disputed bookings safely", async () => {
		const migSchema = `mig_ledger_${randomUUID().replaceAll("-", "")}`;
		await admin.query(`CREATE SCHEMA ${migSchema}`);
		const migPool = new Pool({ connectionString: url, options: `-c search_path=${migSchema},public` });
		try {
			for (const table of ["users", "services", "providers", "provider_services", "availability_slots", "bookings", "provider_master_availability", "provider_date_exceptions", "reviews", "notifications", "disputes", "platform_settings"]) {
				await migPool.query(ddl.find((query) => query.startsWith(`CREATE TABLE IF NOT EXISTS public.${table} (`)).replaceAll("public.", `${migSchema}.`));
			}
			await migPool.query("ALTER TABLE providers ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'");
			await migPool.query("INSERT INTO platform_settings (key, value) VALUES ('commission_rate', '{\"percentage\": 15, \"min_fee\": 50}'::jsonb) ON CONFLICT (key) DO NOTHING");
			await migPool.query(fs.readFileSync(path.join(__dirname, "../migrations/20261011_booking_integrity.sql"), "utf8").replaceAll("public.", `${migSchema}.`));
			await migPool.query(reliabilitySchema.replaceAll("public.", `${migSchema}.`));

			const mProv = randomUUID(), mCust = randomUUID(), mSvc = randomUUID();
			await migPool.query(
				"INSERT INTO users(id,name,email,password,role,custom_id,lat,lng) VALUES($1,'MigP',$2,'u','provider',$3,12,77),($4,'MigC',$5,'u','customer',$6,12,77)",
				[mProv, `${mProv}@e.com`, `SRV${mProv.replaceAll("-", "").slice(0, 20).toUpperCase()}`, mCust, `${mCust}@e.com`, `CUS${mCust.replaceAll("-", "").slice(0, 20).toUpperCase()}`],
			);
			await migPool.query("INSERT INTO services(id,name,description,price,slug) VALUES($1,'Svc','d',1000,'svc')", [mSvc]);

			const legacyDone = randomUUID(), activePaid = randomUUID(), activePartRef = randomUUID(), activeDisp = randomUUID();
			await migPool.query(
				`INSERT INTO bookings (booking_id,provider_id,user_id,service_id,date,start_time,end_time,status,address,price,payment_method,payment_status,razorpay_order_id,razorpay_payment_id) VALUES
				 ($1,$2,$3,$4,'2025-01-01','09:00','10:00','completed','A',2000,'online','paid','order_m_old','pay_m_old'),
				 ($5,$2,$3,$4,'2027-06-01','09:00','10:00','booked','A',1000,'online','paid','order_m_act','pay_m_act'),
				 ($6,$2,$3,$4,'2027-06-02','09:00','10:00','in_progress','A',1000,'online','partially_refunded','order_m_pr','pay_m_pr'),
				 ($7,$2,$3,$4,'2027-06-03','09:00','10:00','confirmed','A',1200,'online','disputed','order_m_disp','pay_m_disp')`,
				[legacyDone, mProv, mCust, mSvc, activePaid, activePartRef, activeDisp],
			);
			await migPool.query(
				"INSERT INTO booking_refunds (booking_id, payment_id, amount_paise, request_key, state) VALUES ($1,'pay_m_pr',40000,'mig-pr','processed')",
				[activePartRef],
			);
			await migPool.query(
				"INSERT INTO disputes (booking_id, raised_by, provider_id, reason, status, gateway_dispute_id, gateway_dispute_status) VALUES ($1,$2,$3,'Chargeback','reviewing','disp_m1','created')",
				[activeDisp, mCust, mProv],
			);

			const ledgerSql = require("../migrations/migrate_provider_ledger").providerLedgerSchema.replaceAll("public.", `${migSchema}.`);
			await migPool.query(ledgerSql);
			await migPool.query(ledgerSql); // Idempotent re-run!

			const ledger = require("../services/financialLedger");
			const migSummary = await ledger.getProviderLedgerSummary(migPool, mProv);
			// Historical completed booking NEVER converted into withdrawable funds!
			assert.equal(migSummary.available_balance_paise, 0);
			assert.equal(migSummary.legacy_gross_earnings_paise, 200000);
			assert.equal(migSummary.legacy_completed_jobs, 1);
			// Pending escrow = 100000 (activePaid) + (100000 - 40000 = 60000) (activePartRef) = 160000 paise.
			assert.equal(migSummary.pending_funds_paise, 160000);
			// Disputed hold = 120000 paise from activeDisp.
			assert.equal(migSummary.disputed_funds_paise, 120000);
		} finally {
			await migPool.end();
			await admin.query(`DROP SCHEMA ${migSchema} CASCADE`);
		}
	});
});

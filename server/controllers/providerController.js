require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const { activeBookingPredicate } = require("../utils/bookingLifecycle");
const Joi = require("joi");
const { deleteAccount } = require("../services/accountDeletion");
const db = require("../config/db");
const cache = require("../utils/cache");
const { singleFlight } = require("../utils/singleFlight");
const { getPriceDetails } = require("../utils/pricing");
const kycStorage = require("../services/kycStorage");
const { kycStatusSql } = require("../utils/kycStatus");
const {
	calculateHaversineDistance,
	estimateTravelTimeMinutes,
	calculateMatchScore,
} = require("../utils/geoUtils");

const {
	generateRealSlots,
} = require("../utils/timeUtils");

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

const {
  validCoordinates,
  pairedCoordinates,
  coordinateFields,
  discoverySchema,
  availabilitySchema
} = require("../utils/location");
let spatialCapability = {
  supported: false,
  expires: 0
};
async function checkPostGisSupport(clientOrPool) {
  if (Date.now() < spatialCapability.expires) return spatialCapability.supported;
  try {
    const result = await clientOrPool.query(`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname='postgis') AND EXISTS (
   SELECT 1 FROM pg_attribute a JOIN pg_type t ON t.oid=a.atttypid
   WHERE a.attrelid=to_regclass('users') AND a.attname='geom' AND NOT a.attisdropped AND t.typname='geography'
  ) AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('users') AND tgname='trg_users_geom_sync' AND tgenabled!='D') AS supported`);
    const supported = result.rows[0]?.supported === true;
    spatialCapability = {
      supported,
      expires: Date.now() + (supported ? 60000 : 5000)
    };
    return supported;
  } catch (_) {
    return false;
  }
}

// Working hours as the booking calendar reads them: one clock-time stretch within a day.
const workingHours = Joi.array().max(50).items(
	Joi.object({
		day: Joi.number().integer().min(0).max(6).required(),
		start: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d(?::\d{2})?$/).required(),
		end: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d(?::\d{2})?$/).required(),
	}).custom((rule, helpers) => (rule.start < rule.end ? rule : helpers.message("The end of a working day has to be after its start"))),
).messages({ "string.pattern.base": "Working hours must be times like 09:00" });

const providerSchema = Joi.object({
	name: Joi.string().min(3).max(100).required(),
	email: Joi.string().email().lowercase().required(),
	phone: Joi.string()
		.pattern(/^\+91 ?[6-9]\d{9}$/)
		.message("Phone must be a valid Indian number (+91 followed by 10 digits)")
		.optional(),
	location: Joi.string().optional(),
	lat: coordinateFields.lat.required(),
	lng: coordinateFields.lng.required(),
	photo: Joi.string().allow("").optional(),
	bio: Joi.string().max(500).allow("").optional(),
	service: Joi.string().required(),
	services: Joi.array()
		.items(
			Joi.object({
				slug: Joi.string().required(),
				price: Joi.number().min(0).required(),
			}),
		)
		.optional(),
	price: Joi.number().min(0).optional(),
	price_unit: Joi.string().optional().default("fixed"),
	availability: workingHours.optional(),
	kyc_doc_type: Joi.string()
		.valid("aadhaar", "driving_license", "certificate")
		.required(),
	kyc_doc_number: Joi.string().min(4).max(100).required(),
	kyc_doc_front: Joi.string().required(),
	kyc_doc_back: Joi.when('kyc_doc_type', { is: Joi.valid('aadhaar', 'driving_license'), then: Joi.string().required(), otherwise: Joi.string().allow('', null).optional() }),
	kyc_declaration: Joi.boolean().valid(true).required(),
}).custom(pairedCoordinates);

const providerUpdateSchema = Joi.object({
	name: Joi.string().min(3).max(100).optional(),
	email: Joi.forbidden().messages({ "any.unknown": "Change your email in your settings, with a code" }),
	phone: Joi.string()
		.pattern(/^\+91 ?[6-9]\d{9}$/)
		.message(
			"Phone must be a valid Indian number (+91 followed by 10 digits starting with 6-9)",
		)
		.optional(),
	password: Joi.forbidden().messages({ "any.unknown": "Use Change password in your settings" }),
	location: Joi.string().optional(),
	lat: coordinateFields.lat.optional(),
	lng: coordinateFields.lng.optional(),
	photo: Joi.string().allow("").optional(),
	bio: Joi.string().max(500).optional(),
	service: Joi.string().optional(),
	service_id: Joi.string().uuid().optional(),
	price: Joi.number().min(0).optional(),
	price_unit: Joi.string().optional(),
	availability: workingHours.optional(),
}).custom(pairedCoordinates);

function localDateStr(dt) {
	const year = dt.getFullYear();
	const month = String(dt.getMonth() + 1).padStart(2, "0");
	const day = String(dt.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

async function insertSlots(client, userId, schedule) {
	await client.query(
		"DELETE FROM provider_master_availability WHERE provider_id = $1",
		[userId],
	);

	const seenRules = new Set();
	const uniqueSchedule = [];
	for (const rule of schedule) {
		const key = `${rule.day}_${rule.start}_${rule.end}`;
		if (!seenRules.has(key)) {
			seenRules.add(key);
			uniqueSchedule.push(rule);
		}
	}

	if (uniqueSchedule.length) {
		await client.query(
			`INSERT INTO provider_master_availability (provider_id, day_of_week, start_time, end_time)
             SELECT $1, * FROM UNNEST($2::int[], $3::time[], $4::time[])
             ON CONFLICT (provider_id, day_of_week, start_time, end_time) DO NOTHING`,
			[userId, uniqueSchedule.map((rule) => rule.day), uniqueSchedule.map((rule) => rule.start), uniqueSchedule.map((rule) => rule.end)],
		);
	}

	await client.query("DELETE FROM availability_slots WHERE provider_id = $1", [
		userId,
	]);

	// A month of hourly slots is a few hundred rows: one statement, not one trip each.
	const slots = generateRealSlots(uniqueSchedule);
	if (slots.length) {
		await client.query(
			`INSERT INTO availability_slots (provider_id, date, start_time, end_time)
             SELECT $1, * FROM UNNEST($2::date[], $3::time[], $4::time[])`,
			[userId, slots.map((s) => s.date), slots.map((s) => s.start_time), slots.map((s) => s.end_time)],
		);
	}
}

async function createProvider(req, res, next) {
	if (!req.user || req.user.role !== "provider") return res.status(403).json({ error: "Sign in with a provider account to apply" });
	const { error, value } = providerSchema.validate(req.body);
	if (error) return res.status(400).json({ error: error.details[0].message });
	if (req.user.email && value.email.toLowerCase() !== req.user.email.toLowerCase()) return res.status(400).json({ error: "Use the email address on your provider account" });
	if (value.kyc_doc_back && value.kyc_doc_back === value.kyc_doc_front) return res.status(400).json({ error: "Upload separate front and back documents" });
	try {
		if (!(await kycStorage.documentExists(value.kyc_doc_front, req.user.id)) || (value.kyc_doc_back && !(await kycStorage.documentExists(value.kyc_doc_back, req.user.id)))) return res.status(400).json({ error: "Upload the required documents again before submitting." });
	} catch (err) {
		if (err.message === "Invalid document reference") return res.status(400).json({ error: "Upload the required documents again before submitting." });
		return res.status(503).json({ error: "Private document storage is unavailable. Please try again later." });
	}

	const {
		name,
		phone,
		service,
		services: extraServices,
		price,
		price_unit,
		availability,
		location,
		lat,
		lng,
		photo,
		bio,
		kyc_doc_type,
		kyc_doc_number,
		kyc_doc_front,
		kyc_doc_back,
	} = value;

	const client = await db.connect();
	try {
		await client.query("BEGIN");

		const sRow = await client.query("SELECT id FROM services WHERE slug=$1", [
			service,
		]);
		if (!sRow.rows.length) {
			await client.query("ROLLBACK");
			return res
				.status(400)
				.json({ error: `Unknown service slug: ${service}` });
		}
		const serviceId = sRow.rows[0].id;

		const userInsert = await client.query(
			`UPDATE users SET name=$2, phone=$3, location=$4, lat=$5, lng=$6, photo=COALESCE($7,photo), bio=$8 WHERE id=$1 AND role='provider' RETURNING id,custom_id`,
			[req.user.id, name, phone || null, location || null, lat, lng, photo || null, bio || null],
		);
		if (!userInsert.rows.length) { await client.query("ROLLBACK"); return res.status(403).json({ error: "Provider account not found" }); }
		const userId = userInsert.rows[0].id;
		const customId = userInsert.rows[0].custom_id;

		// Signing up or sending an ID first already creates a bare row. Only an account that
		// already offers a service, or that was reviewed, has really applied before.
		const application = await client.query(
			`INSERT INTO providers (
                user_id, availability, status,
                kyc_doc_type, kyc_doc_number, kyc_doc_front, kyc_doc_back,
                kyc_status, is_verified, kyc_submitted_at, kyc_version
            )
            VALUES ($1,$2,'pending',$3,$4,$5,$6,'pending',FALSE,NOW(),1)
            ON CONFLICT (user_id) DO UPDATE SET
                availability = EXCLUDED.availability, status = 'pending',
                kyc_doc_type = EXCLUDED.kyc_doc_type, kyc_doc_number = EXCLUDED.kyc_doc_number,
                kyc_doc_front = EXCLUDED.kyc_doc_front, kyc_doc_back = EXCLUDED.kyc_doc_back,
                kyc_status = 'pending', is_verified = FALSE, verification_badge = NULL, verified_at = NULL,
                kyc_submitted_at = NOW(), kyc_version = providers.kyc_version + 1,
                kyc_reviewed_by = NULL, kyc_reviewed_at = NULL, kyc_rejection_reason = NULL
            WHERE providers.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM provider_services ps WHERE ps.provider_id = providers.user_id)
            RETURNING user_id`,
			[
				userId,
				JSON.stringify(availability ?? []),
				kyc_doc_type || null,
				kyc_doc_number || null,
				kyc_doc_front || null,
				kyc_doc_back || null,
			],
		);
		if (!application.rows.length) {
			await client.query("ROLLBACK");
			return res.status(409).json({ error: "An application already exists for this account" });
		}

		await client.query(
			`INSERT INTO provider_services (provider_id, service_id, price, price_unit, is_visible)
             VALUES ($1,$2,$3,$4,TRUE)
             ON CONFLICT (provider_id, service_id) 
             DO NOTHING`,
			[userId, serviceId, price ?? 0, price_unit ?? "fixed"],
		);

		for (const svc of extraServices ?? []) {
			const r = await client.query("SELECT id FROM services WHERE slug=$1", [
				svc.slug,
			]);
			if (!r.rows.length) continue;
			await client.query(
				`INSERT INTO provider_services (provider_id, service_id, price, price_unit, is_visible)
                 VALUES ($1,$2,$3,'fixed',TRUE)
                 ON CONFLICT (provider_id, service_id) 
                 DO UPDATE 
                 SET price=EXCLUDED.price`,
				[userId, r.rows[0].id, svc.price],
			);
		}

		await insertSlots(client, userId, availability ?? []);
		await client.query("COMMIT");
		cache.delPattern("providers_");
		res.status(201).json({
			message: "Provider created successfully",
			user_id: userId,
			custom_id: customId,
		});
	} catch (err) {
		await client.query("ROLLBACK");
		if (err.code === "23505") return res.status(409).json({ error: "An application already exists for this account" });
		console.error("Provider application failed:", err.code || err.name, err.message);
		return res.status(500).json({ error: "Unable to submit the application. Please try again." });
	} finally {
		client.release();
	}
}

async function uploadKycDocument(req, res) {
	if (req.user?.role !== "provider") return res.status(403).json({ error: "A provider account is required" });
	if (!req.file) return res.status(400).json({ error: "Select a document to upload" });
	try { kycStorage.validateDocument(req.file.buffer, req.file.mimetype); }
	catch (error) { return res.status(400).json({ error: error.message }); }
	try {
		const reference = await kycStorage.storeDocument(req.user.id, req.file.buffer, req.file.mimetype);
		return res.json({ success: true, url: reference, storage: "private" });
	} catch (error) {
		return res.status(503).json({ error: error.code === "KYC_STORAGE_DISABLED" ? "Identity document uploads are currently unavailable. Please contact support or try again later." : "Private document storage is unavailable. Please try again later." });
	}
}

async function getKycPresignedUrl(_req, res) {
	return res.status(410).json({ error: "Direct KYC uploads are unavailable; use authenticated document upload." });
}

async function getProviders(req, res, next) {
  try {
    const {
      error,
      value
    } = discoverySchema.validate(req.query);
    if (error) return res.status(400).json({
      error: error.details[0].message
    });
    const {
      service,
      lat,
      lng,
      radius,
      sort_by,
      min_rating,
      max_price,
      date,
      start_time,
      page,
      limit
    } = value;
    const hasUserCoords = validCoordinates(lat, lng);
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    // Always a page: a popular city can have thousands of matches.
    const limitNum = limit != null ? Math.min(100, Math.max(1, parseInt(limit, 10))) : 50;
    const cacheKey = "providers_" + JSON.stringify({
      service,
      lat,
      lng,
      radius,
      sort_by,
      min_rating,
      max_price,
      date,
      start_time,
      page: pageNum,
      limit: limitNum
    });
    const send = ({ providers, total, hasMore }) => {
      if (typeof res.set === "function") {
        res.set("X-Total-Count", String(total));
        res.set("X-Page", String(pageNum));
        res.set("X-Limit", String(limitNum));
        res.set("X-Total-Pages", String(Math.ceil(total / limitNum) || 1));
        res.set("X-Has-More", String(hasMore));
      }
      return res.json(providers);
    };
    if (!date) {
      const cached = cache.get(cacheKey);
      if (cached) return send(cached);
    }
    return send(await singleFlight(cacheKey, async () => {
    let spatial = hasUserCoords && (await checkPostGisSupport(db));
    // Everyone stands somewhere slightly different, so searches are read per neighbourhood
    // (about 5 km) with a margin, and shared. Each person's exact distance is worked out below.
    const near = hasUserCoords ? { lat: Math.round(lat / 0.05) * 0.05, lng: Math.round(lng / 0.05) * 0.05, radius: radius + 4 } : null;
    const select = async () => {
      const params = [],
        where = ["p.status = 'approved'"];
      if (spatial) {
        params.push(near.lng, near.lat, near.radius * 1000);
        where.push("(ST_DWithin(u.geom,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3,false) OR u.geom IS NULL)");
      }
      if (service) {
        params.push(service);
        where.push(`(LOWER(s.slug)=LOWER($${params.length}) OR s.id::text=$${params.length})`);
      }
      if (min_rating != null) {
        params.push(min_rating);
        where.push(`COALESCE(p.rating,0)>=$${params.length}`);
      }
      if (max_price != null) {
        params.push(max_price);
        where.push(`ps.price<=$${params.length}`);
      }
      if (hasUserCoords && !spatial) {
        // A box around the circle, so the lat/lng index can discard the rest of the country.
        const latSpan = near.radius / 111 + 0.01, lngSpan = latSpan / Math.max(0.01, Math.cos(Math.min(89, Math.abs(near.lat) + latSpan) * Math.PI / 180));
        params.push(near.lat - latSpan, near.lat + latSpan);
        where.push(`u.lat BETWEEN $${params.length - 1} AND $${params.length}`);
        if (Math.abs(near.lng) + lngSpan < 180) {
          params.push(near.lng - lngSpan, near.lng + lngSpan);
          where.push(`u.lng BETWEEN $${params.length - 1} AND $${params.length}`);
        }
      }
      // Only what ranking needs. The page's details are read once it is known who is on it.
      return db.query(`SELECT DISTINCT ON (u.id) u.lat,u.lng,ps.id AS offer_id,ps.price,p.rating,p.user_id
    FROM providers p JOIN users u ON p.user_id=u.id
    JOIN provider_services ps ON ps.provider_id=p.user_id AND ps.is_visible=TRUE
    JOIN services s ON s.id=ps.service_id WHERE ${where.join(" AND ")}
    ORDER BY u.id,ps.created_at ASC,ps.id ASC`, params);
    };
    const candidatesKey = "providers_near_" + JSON.stringify([near, service, min_rating, max_price]);
    const candidates = cache.get(candidatesKey) || await singleFlight(candidatesKey, async () => {
      let result;
      try {
        result = await select();
      } catch (err) {
        if (!spatial || !["42703", "42883", "42704"].includes(err.code)) throw err;
        spatial = false;
        spatialCapability = {
          supported: false,
          expires: Date.now() + 5000
        };
        result = await select();
      }
      cache.set(candidatesKey, result.rows, 30000, { local: true });
      return result.rows;
    });
    let providers = candidates.map(p => {
      const distance = hasUserCoords ? calculateHaversineDistance(lat, lng, p.lat, p.lng) : null;
      return {
        ...p,
        distance_km: distance,
        travel_time_mins: distance == null ? null : estimateTravelTimeMinutes(distance),
        is_nearby: distance == null ? null : distance <= radius,
        availability_status: "unknown"
      };
    });
    if (hasUserCoords) providers = providers.filter(p => p.is_nearby === true);

    const avgPrice = providers.length ? providers.reduce((sum, p) => sum + Number(p.price), 0) / providers.length : 500;
    for (const p of providers) p.match_score = calculateMatchScore({
      distanceKm: p.distance_km,
      maxRadiusKm: radius,
      rating: p.rating,
      price: Number(p.price),
      avgPrice,
      hasAvailableSlots: null
    });
    const mode = sort_by || (hasUserCoords ? "recommended" : "rating");
    const byId = (a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0);
    providers.sort((a, b) => {
      if (mode === "distance") return (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity) || byId(a, b);
      if (mode === "price_asc") return Number(a.price) - Number(b.price) || byId(a, b);
      if (mode === "price_desc") return Number(b.price) - Number(a.price) || byId(a, b);
      if (mode === "rating") return Number(b.rating ?? 0) - Number(a.rating ?? 0) || byId(a, b);
      return b.match_score - a.match_score || (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity) || Number(b.rating ?? 0) - Number(a.rating ?? 0) || byId(a, b);
    });

    const pageEnd = pageNum * limitNum;
    let unchecked = 0;
    if (date) {
      const schedule = require("../services/bookingSchedule");
      const available = [];
      // Best matches first, stopping as soon as the page is full. Read in growing groups, so
      // a day when nearly everyone is busy takes a few queries and not one set per provider.
      let checked = 0;
      let size = Math.min(100, Math.max(4, pageEnd));
      while (checked < providers.length && available.length < pageEnd) {
        const group = providers.slice(checked, checked + size);
        checked += group.length;
        size = Math.min(200, size * 2);
        const [details, calendars] = await Promise.all([
          loadOffers(group),
          schedule.loadCalendars(db, group.map(p => p.user_id), date, 1),
        ]);
        const free = await mapLimit(group, 10, async p => {
          const offer = details.get(p.offer_id);
          if (!offer) return null;
          try {
            const [day] = await schedule.getAvailability(db, {
              provider_id: p.user_id,
              service_id: offer.service_id,
              from: date,
              days: 1,
              preferredStart: start_time,
              latitude: lat,
              longitude: lng,
              radius
            }, new Date(), {
              calendar: calendars.get(p.user_id),
              selected: { price: offer.price, name: offer.service, service_id: offer.service_id, provider_lat: p.lat, provider_lng: p.lng }
            });
            if (!(start_time ? day?.free_slots.some(slot => slot.start === start_time) : day?.free_slots.length)) return null;
            return {
              ...p,
              availability_status: "available",
              match_score: calculateMatchScore({
                distanceKm: p.distance_km,
                maxRadiusKm: radius,
                rating: p.rating,
                price: Number(p.price),
                avgPrice,
                hasAvailableSlots: true
              })
            };
          } catch (err) {
            // Unverifiable travel hides one provider for now; it must not fail the search.
            if ([400, 409, 503].includes(err.status)) return null;
            throw err;
          }
        });
        available.push(...free.filter(Boolean));
      }
      unchecked = providers.length - checked;
      // Everyone here gains the same availability points, so the ranking order still holds.
      providers = available;
    }

    const page = providers.slice(pageEnd - limitNum, pageEnd);
    const details = await loadOffers(page);
    const found = {
      // The base is often the provider's home. Anyone can search, so they get a distance, not the spot.
      providers: page.filter(p => details.has(p.offer_id)).map(p => {
        const { offer_id, lat: _lat, lng: _lng, distance_km, ...shown } = { ...details.get(p.offer_id), ...p };
        return { ...shown, distance_km: distance_km == null ? null : Math.round(distance_km * 10) / 10 };
      }),
      // With a day chosen this counts the ones checked so far; X-Has-More says if there may be others.
      total: providers.length,
      hasMore: providers.length > pageEnd || unchecked > 0
    };
    if (!date) cache.set(cacheKey, found, 15000, { local: true });
    return found;
    }));
  } catch (err) {
    next(err);
  }
}

/** What a search result shows, for these offers only. Contact details are not part of it. */
async function loadOffers(offers) {
  if (!offers.length) return new Map();
  const { rows } = await db.query(`SELECT ps.id AS offer_id,u.name,u.photo,u.bio,u.location,u.custom_id,
    s.name AS service,s.slug AS service_slug,s.id AS service_id,ps.price,ps.price_unit,
    p.availability,COALESCE(p.is_verified,FALSE) AS is_verified,p.verification_badge,
    COALESCE(p.kyc_status,'pending') AS kyc_status
    FROM provider_services ps JOIN providers p ON p.user_id=ps.provider_id JOIN users u ON u.id=p.user_id
    JOIN services s ON s.id=ps.service_id WHERE ps.provider_id=ANY($1::uuid[]) AND ps.id::text=ANY($2::text[])`,
    [offers.map(p => p.user_id), offers.map(p => String(p.offer_id))]);
  return new Map(rows.map(({ offer_id, ...row }) => [offer_id, row]));
}

async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]); }
  }));
  return results;
}

async function matchProviders(req, res, next) {
	return getProviders(req, res, next);
}

async function getProviderById(req, res, next) {
	try {
		const { custom_id } = req.params;
		const providerId = await resolveProviderId(db, custom_id);
		if (!providerId)
			return res.status(404).json({ error: "Provider not found" });

		const selectedService = req.query.service_id || req.query.service;
		if(selectedService!==undefined && (typeof selectedService!=="string" || selectedService.length>100))return res.status(400).json({error:"Invalid service identifier"});
		const providerRes = await db.query(
			`SELECT u.id, u.name, u.role, u.custom_id,
                    u.location, u.photo, u.bio,
                    p.rating AS rating, p.availability,
                    ps.price, ps.price_unit, 
                    s.name AS service, s.slug AS service_slug, s.id AS service_id,
                    COALESCE(p.is_verified, FALSE) AS is_verified,
                    p.verification_badge,
                    COALESCE(p.kyc_status, 'pending') AS kyc_status
             FROM providers p
             JOIN users u ON u.id = p.user_id
             LEFT JOIN provider_services ps ON ps.provider_id = u.id AND ps.is_visible = TRUE
             LEFT JOIN services s ON s.id=ps.service_id
             WHERE u.id = $1 AND u.deleted_at IS NULL ${selectedService ? "AND (s.id::text=$2 OR s.slug=$2)" : ""}
             ORDER BY ps.created_at,ps.id LIMIT 1`,
			selectedService ? [providerId,selectedService] : [providerId],
		);
		if (!providerRes.rows.length)
			return res.status(404).json({ error: "Provider not found" });

		const provider = providerRes.rows[0];

		const masterRes = await db.query(
			`SELECT day_of_week AS day, 
                    TO_CHAR(start_time, 'HH24:MI') AS start, 
                    TO_CHAR(end_time, 'HH24:MI') AS end
             FROM provider_master_availability
             WHERE provider_id = $1
             ORDER BY day_of_week ASC`,
			[provider.id],
		);

		let weeklyAvailability = [];
		if (masterRes.rows.length > 0) {
			weeklyAvailability = masterRes.rows.map((r) => ({
				day: Number(r.day),
				start: r.start,
				end: r.end,
			}));
		} else if (provider.availability) {
			if (typeof provider.availability === "string") {
				try {
					weeklyAvailability = JSON.parse(provider.availability);
				} catch (e) {
					weeklyAvailability = [];
				}
			} else if (Array.isArray(provider.availability)) {
				weeklyAvailability = provider.availability;
			}
		}

		const servicesRes = await db.query(
			`SELECT s.id, s.name, s.slug, s.description, s.image_url,
                    ps.price, ps.price_unit, ps.is_visible
             FROM provider_services ps
             JOIN services s ON s.id = ps.service_id
             WHERE ps.provider_id = $1`,
			[provider.id],
		);

		let slots = [];
		try {
			const slotsRes = await db.query(
				`SELECT 
					TO_CHAR(s.date,'YYYY-MM-DD') AS date_str,
					TO_CHAR(s.start_time, 'HH24:MI') AS start_time,
					TO_CHAR(s.end_time, 'HH24:MI') AS end_time,
					EXISTS (
						SELECT 1 FROM bookings b
						WHERE b.provider_id = s.provider_id
						  AND b.date = s.date
						  AND b.start_time = s.start_time
						  AND ${activeBookingPredicate}
					) AS is_booked
				 FROM availability_slots s
				 WHERE s.provider_id = $1 
				   AND s.date >= CURRENT_DATE 
				   AND s.date <= CURRENT_DATE + INTERVAL '30 days'
				   AND NOT EXISTS (SELECT 1 FROM provider_date_exceptions x WHERE x.provider_id = s.provider_id AND x.date = s.date AND NOT x.is_available)
				 ORDER BY s.date, s.start_time`,
				[provider.id],
			);
			slots = slotsRes.rows.map((s) => ({
				date: s.date_str,
				start_time: s.start_time,
				end_time: s.end_time,
				start: s.start_time,
				end: s.end_time,
				isBooked: s.is_booked === true,
			}));

			if (slots.length === 0 && weeklyAvailability.length > 0) {
				const generated = generateRealSlots(weeklyAvailability);
				slots = generated.map((s) => ({
					date: typeof s.date === "string" ? s.date.slice(0, 10) : localDateStr(s.date),
					start_time: s.start_time,
					end_time: s.end_time,
					start: s.start_time,
					end: s.end_time,
					isBooked: false,
				}));
			}
		} catch (slotsErr) {
			console.warn("Slots query fallback in getProviderById:", slotsErr.message);
		}

		res.json({
			message: "Provider fetched",
			provider: {
				...provider,
				availability: weeklyAvailability,
				slots,
				services: servicesRes.rows,
			},
		});
	} catch (err) {
		next(err);
	}
}

async function updateProvider(req, res, next) {
	const { error, value } = providerUpdateSchema.validate(req.body);
	if (error) return res.status(400).json({ error: error.details[0].message });

	const id = req.params.id;
	const {
		name,
		phone,
		location,
		lat,
		lng,
		photo,
		bio,
		service,
		service_id: bodyServiceId,
		price,
		price_unit,
		availability,
	} = value;

	const providerId = await resolveProviderId(db, id);
	if (!providerId) return res.status(404).json({ error: "Provider not found" });

	if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
		return res.status(403).json({
			error: "Access denied. Cannot modify another provider's account.",
		});
	}

	const client = await db.connect();
	try {
		await client.query("BEGIN");

		let clearCoordinates=false;
  if(location !== undefined && !validCoordinates(lat,lng)){
   const previous=await client.query("SELECT location FROM users WHERE id=$1",[providerId]);
   clearCoordinates=previous.rows.length>0 && location.trim()!==(previous.rows[0].location||"").trim();
  }
		await client.query(
			`UPDATE users SET
                name=COALESCE($1,name), location=COALESCE($2,location), photo=COALESCE($3,photo), bio=COALESCE($4,bio), phone=COALESCE($5,phone),
                lat=CASE WHEN $9 THEN NULL ELSE COALESCE($6,lat) END, lng=CASE WHEN $9 THEN NULL ELSE COALESCE($7,lng) END
             WHERE id=$8`,
			[name, location, photo, bio, phone, lat, lng, providerId, clearCoordinates],
		);

		let serviceId = bodyServiceId ?? null;
		if (!serviceId && service) {
			const s = await client.query("SELECT id FROM services WHERE slug=$1", [
				service,
			]);
			if (!s.rows.length) {
				await client.query("ROLLBACK");
				return res
					.status(400)
					.json({ error: `Unknown service slug: ${service}` });
			}
			serviceId = s.rows[0].id;
		}

		if (serviceId) {
			await client.query(
				`INSERT INTO provider_services (provider_id, service_id, price, price_unit, is_visible)
                 VALUES ($1, $2, $3, $4, TRUE)
                 ON CONFLICT (provider_id, service_id)
                 DO UPDATE SET 
                    price = COALESCE(EXCLUDED.price, provider_services.price), 
                    price_unit = COALESCE(EXCLUDED.price_unit, provider_services.price_unit)`,
				[providerId, serviceId, price ?? 0, price_unit ?? "fixed"],
			);
		}

		if (availability) {
			const parsedAvailability =
				typeof availability === "string"
					? JSON.parse(availability)
					: availability;

			await insertSlots(client, providerId, parsedAvailability);
			await client.query(
				`UPDATE providers SET availability=$1 WHERE user_id=$2`,
				[JSON.stringify(parsedAvailability), providerId],
			);
		}

		await client.query("COMMIT");
		cache.delPattern("providers_");
		res.json({ message: "Provider updated successfully" });
	} catch (err) {
		await client.query("ROLLBACK");
		next(err);
	} finally {
		client.release();
	}
}

async function getProviderServices(req, res, next) {
	try {
		const providerId = await resolveProviderId(db, req.params.id);
		if (!providerId)
			return res.status(404).json({ error: "Provider not found" });

		const result = await db.query(
			`SELECT s.id, s.name, s.slug, s.description, s.image_url,
                    ps.price, ps.price_unit, ps.is_visible
             FROM provider_services ps
             JOIN services s ON s.id = ps.service_id
             WHERE ps.provider_id = $1
             ORDER BY ps.created_at ASC`,
			[providerId],
		);
		res.json(result.rows);
	} catch (err) {
		next(err);
	}
}

async function addProviderService(req, res, next) {
	const { slug, price, description, price_unit, availability } = req.body;

	if (!slug || price == null)
		return res.status(400).json({ error: "slug and price are required" });

	const parsedPrice = parseFloat(price);
	if (isNaN(parsedPrice) || parsedPrice < 0)
		return res
			.status(400)
			.json({ error: "price must be a non-negative number" });

	const client = await db.connect();
	try {
		await client.query("BEGIN");

		const providerId = await resolveProviderId(client, req.params.id);
		if (!providerId) {
			await client.query("ROLLBACK");
			return res.status(404).json({ error: "Provider not found" });
		}

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			await client.query("ROLLBACK");
			return res.status(403).json({
				error: "Access denied. Cannot modify another provider's services.",
			});
		}

		await client.query(
			`INSERT INTO providers (user_id, rating, availability)
             VALUES ($1, NULL, '[]')
             ON CONFLICT (user_id) DO NOTHING`,
			[providerId],
		);

		const sRow = await client.query("SELECT id FROM services WHERE slug=$1", [
			slug,
		]);
		if (!sRow.rows.length) {
			await client.query("ROLLBACK");
			return res.status(400).json({ error: `Unknown service slug: ${slug}` });
		}
		const serviceId = sRow.rows[0].id;

		const result = await client.query(
			`INSERT INTO provider_services (provider_id, service_id, price, price_unit, is_visible, slug, description)
             VALUES ($1, $2, $3, COALESCE($4, 'fixed'), TRUE, $5, $6)
             ON CONFLICT (provider_id, service_id)
             DO UPDATE SET 
                price = EXCLUDED.price, 
                price_unit = COALESCE(EXCLUDED.price_unit, provider_services.price_unit),
                is_visible = TRUE,
                slug = COALESCE(EXCLUDED.slug, provider_services.slug),
                description = COALESCE(EXCLUDED.description, provider_services.description)
             RETURNING *`,
			[
				providerId,
				serviceId,
				parsedPrice,
				price_unit || null,
				slug,
				description ?? null,
			],
		);

		if (availability && Array.isArray(availability.days)) {
			const customSchedule = availability.days.map((day) => ({
				day: Number(day),
				start: availability.startTime || "09:00:00",
				end: availability.endTime || "18:00:00",
			}));

			const { error: badHours } = workingHours.validate(customSchedule);
			if (badHours) {
				await client.query("ROLLBACK");
				return res.status(400).json({ error: badHours.details[0].message });
			}
			await insertSlots(client, providerId, customSchedule);
		}

		await client.query("COMMIT");
		cache.delPattern("providers_");
		res
			.status(201)
			.json({ message: "Service added successfully", data: result.rows[0] });
	} catch (err) {
		await client.query("ROLLBACK");
		next(err);
	} finally {
		client.release();
	}
}

async function removeProviderService(req, res, next) {
	try {
		const providerId = await resolveProviderId(db, req.params.id);
		if (!providerId)
			return res.status(404).json({ error: "Provider not found" });

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			return res.status(403).json({
				error: "Access denied. Cannot delete another provider's service.",
			});
		}

		const result = await db.query(
			`DELETE FROM provider_services WHERE provider_id=$1 AND service_id=$2::uuid`,
			[providerId, req.params.service_id],
		);
		if (!result.rowCount)
			return res
				.status(404)
				.json({ error: "Service not found on this provider" });
		cache.delPattern("providers_");
		res.json({ message: "Service removed" });
	} catch (err) {
		next(err);
	}
}

async function toggleServiceVisibility(req, res, next) {
	try {
		const { is_visible } = req.body;
		if (typeof is_visible !== "boolean")
			return res.status(400).json({ error: "is_visible must be a boolean" });

		const providerId = await resolveProviderId(db, req.params.id);
		if (!providerId)
			return res.status(404).json({ error: "Provider not found" });

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			return res.status(403).json({
				error: "Access denied. Cannot update another provider's service visibility.",
			});
		}

		const result = await db.query(
			`UPDATE provider_services SET is_visible=$1
             WHERE provider_id=$2 AND service_id=$3::uuid RETURNING *`,
			[is_visible, providerId, req.params.service_id],
		);
		cache.delPattern("providers_");
		if (!result.rowCount)
			return res
				.status(404)
				.json({ error: "Service not found on this provider" });

		res.json({
			message: is_visible ? "Service is now live" : "Service paused",
			data: result.rows[0],
		});
	} catch (err) {
		next(err);
	}
}

async function getProviderAvailability(req, res, next) {
  try {
    const {
      error,
      value
    } = availabilitySchema.validate(req.query);
    if (error) return res.status(400).json({
      error: error.details[0].message
    });
    const provider = await resolveProviderId(db, req.params.id);
    if (!provider) return res.status(404).json({
      error: "Provider not found"
    });
    let service = value.service_id || value.service;
    if (!service) {
      const result = await db.query("SELECT service_id FROM provider_services WHERE provider_id=$1 AND is_visible=TRUE ORDER BY created_at,id LIMIT 1", [provider]);
      service = result.rows[0]?.service_id;
    }
    if (!service) return res.status(409).json({
      error: "Provider has no visible services"
    });
    const availability = await require("../services/bookingSchedule").getAvailability(db, {
      provider_id: provider,
      service_id: service,
      from: value.from,
      days: value.days,
      latitude: value.lat,
      longitude: value.lng,
      radius: value.radius
    });
    return res.json({
      provider_id: provider,
      availability
    });
  } catch (err) {
    next(err);
  }
}

async function deleteProvider(req, res, next) {
	try {
		const providerId = await resolveProviderId(db, req.params.id);
		if (!providerId)
			return res.status(404).json({ error: "Provider not found" });

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			return res.status(403).json({
				error: "Access denied. Cannot delete another provider's account.",
			});
		}

		// The same rules as deleting any account: not while a booking or a payout is open.
		if (!await deleteAccount(providerId)) return res.status(404).json({ error: "No provider found" });
		cache.delPattern("providers_");
		res.json({ message: "Provider deleted successfully" });
	} catch (err) {
		next(err);
	}
}

const kycSubmitSchema = Joi.object({
	kyc_doc_type: Joi.string()
		.valid("aadhaar", "driving_license", "certificate", "pan", "voter_id")
		.required()
		.messages({
			"any.only": "Document type must be Aadhaar, Driving License, Trade Certificate, PAN, or Voter ID",
			"any.required": "Document type is required",
		}),
	kyc_doc_number: Joi.string().min(4).max(100).required().messages({
		"string.min": "Document number must have at least 4 characters",
		"any.required": "Document identification number is required",
	}),
	kyc_doc_front: Joi.string().required().messages({
		"any.required": "Front photo of your document is required",
	}),
	kyc_doc_back: Joi.when('kyc_doc_type', { is: Joi.valid('aadhaar', 'driving_license', 'voter_id'), then: Joi.string().required(), otherwise: Joi.string().allow('', null).optional() }),
	kyc_declaration: Joi.boolean().valid(true).required().messages({
		"any.only": "You must accept the truthfulness and verification declaration",
		"any.required": "Verification declaration is required",
	}),
});

async function getKycStatus(req, res, next) {
	try {
		const targetParam = req.params.id;
		const providerId = await resolveProviderId(db, targetParam);
		if (!providerId) {
			return res.status(404).json({ error: "Provider not found" });
		}

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			return res.status(403).json({ error: "Access denied. Cannot view other provider's KYC documents." });
		}

		const result = await db.query(
			`SELECT u.id, u.name, u.email, u.phone,
			        ${kycStatusSql} AS kyc_status,
			        COALESCE(p.is_verified, FALSE) AS is_verified,
			        p.verification_badge,
			        p.kyc_doc_type,
			        p.kyc_doc_number,
			        p.kyc_doc_front,
			        p.kyc_doc_back,
			        CASE WHEN p.kyc_version > 0 THEN p.kyc_rejection_reason ELSE p.rejection_reason END AS rejection_reason,
			        p.verified_at,
			        p.kyc_submitted_at, p.kyc_version
			 FROM users u
			 LEFT JOIN providers p ON p.user_id = u.id
			 WHERE u.id = $1`,
			[providerId],
		);

		if (!result.rows.length) {
			return res.status(404).json({ error: "Provider not found" });
		}

		const kyc = { ...result.rows[0] };
		for (const side of ['front', 'back']) {
			const field = `kyc_doc_${side}`;
			try { if (kyc[field]) kycStorage.assertKey(kyc[field], providerId); }
			catch { kyc[field] = null; }
		}

		res.json({
			success: true,
			kyc,
		});
	} catch (err) {
		next(err);
	}
}

async function submitKyc(req, res, next) {
	try {
		const targetParam = req.params.id;
		const providerId = await resolveProviderId(db, targetParam);
		if (!providerId) {
			return res.status(404).json({ error: "Provider not found" });
		}

		if (req.user && req.user.role !== "admin" && req.user.id !== providerId) {
			return res.status(403).json({ error: "Access denied. Cannot update another provider's KYC documents." });
		}

		const { error, value } = kycSubmitSchema.validate(req.body);
		if (error) {
			return res.status(400).json({ error: error.details[0].message });
		}

		const { kyc_doc_type, kyc_doc_number, kyc_doc_front, kyc_doc_back } = value;
		if (kyc_doc_back && kyc_doc_back === kyc_doc_front) return res.status(400).json({ error: "Upload separate front and back documents" });
		try {
			if (!(await kycStorage.documentExists(kyc_doc_front, providerId)) ||
				(kyc_doc_back && !(await kycStorage.documentExists(kyc_doc_back, providerId)))) {
				return res.status(400).json({ error: "Upload the required documents again before submitting." });
			}
		} catch (error) {
			if (error.message === "Invalid document reference") return res.status(400).json({ error: "Upload the required documents again before submitting." });
			return res.status(503).json({ error: "Private document storage is unavailable. Please try again later." });
		}
		const sanitizedDocNumber = kyc_doc_number.trim().toUpperCase();

		const updateRes = await db.query(
			`INSERT INTO providers (user_id, kyc_doc_type, kyc_doc_number, kyc_doc_front, kyc_doc_back, kyc_status, kyc_submitted_at, rejection_reason, status, is_verified, verification_badge, verified_at, kyc_version)
			 VALUES ($1, $2, $3, $4, $5, 'pending', now(), NULL, 'pending', FALSE, NULL, NULL, 1)
			 ON CONFLICT (user_id) DO UPDATE SET
			    kyc_doc_type = EXCLUDED.kyc_doc_type,
			    kyc_doc_number = EXCLUDED.kyc_doc_number,
			    kyc_doc_front = EXCLUDED.kyc_doc_front,
			    kyc_doc_back = EXCLUDED.kyc_doc_back,
			    kyc_status = 'pending',
			    kyc_submitted_at = now(),
			    kyc_version = providers.kyc_version + 1,
			    kyc_reviewed_by = NULL,
			    kyc_reviewed_at = NULL,
			    kyc_rejection_reason = NULL,
			    is_verified = FALSE,
			    verification_badge = NULL,
			    verified_at = NULL
			 WHERE providers.kyc_status <> 'pending'
			    OR providers.kyc_doc_type IS DISTINCT FROM EXCLUDED.kyc_doc_type
			    OR providers.kyc_doc_number IS DISTINCT FROM EXCLUDED.kyc_doc_number
			    OR providers.kyc_doc_front IS DISTINCT FROM EXCLUDED.kyc_doc_front
			    OR providers.kyc_doc_back IS DISTINCT FROM EXCLUDED.kyc_doc_back
			 RETURNING user_id, kyc_doc_type, kyc_doc_number, kyc_doc_front, kyc_doc_back, kyc_status, kyc_submitted_at, is_verified, verification_badge, kyc_version`,
			[providerId, kyc_doc_type, sanitizedDocNumber, kyc_doc_front, kyc_doc_back || null],
		);
		if (!updateRes.rows.length) {
			return res.json({ success: true, message: "These documents are already awaiting review.", kyc: { user_id: providerId, kyc_status: 'pending', is_verified: false, verification_badge: null } });
		}

		try {
			await db.query(
				`INSERT INTO notifications (user_id, title, message, type, data)
				 VALUES ($1, $2, $3, 'system', $4)`,
				[
					providerId,
					"📋 KYC Documents Received",
					"Your identity verification documents have been submitted for review.",
					JSON.stringify({ kyc_status: "pending", submitted_at: new Date().toISOString() }),
				],
			);
		} catch (notifErr) {
			console.warn("Could not dispatch KYC submission notification:", notifErr.message);
		}

		cache.delPattern("provider");

		res.json({
			success: true,
			message: "KYC documents submitted for review.",
			kyc: updateRes.rows[0],
		});
	} catch (err) {
		console.error("KYC submission failed:", err.code || err.name, err.message);
		return res.status(500).json({ error: "Unable to submit the documents. Please try again." });
	}
}

async function viewKycDocument(req, res, next) {
	try {
		const providerId = await resolveProviderId(db, req.params.id);
		if (!providerId) return res.status(404).json({ error: "Document not found" });
		if (!req.user || (req.user.role !== 'admin' && req.user.id !== providerId)) return res.status(403).json({ error: "Access denied" });
		if (!['front', 'back'].includes(req.params.side)) return res.status(404).json({ error: "Document not found" });
		const result = await db.query('SELECT kyc_doc_front, kyc_doc_back FROM providers WHERE user_id=$1', [providerId]);
		const key = result.rows[0]?.[`kyc_doc_${req.params.side}`];
		if (!key) return res.status(404).json({ error: "Document not found" });
		let bytes, mime;
		try { bytes = await kycStorage.readDocument(key, providerId); mime = kycStorage.detectDocumentType(bytes); }
		catch { return res.status(503).json({ error: "Document unavailable. Please try again or resubmit it." }); }
		const extension = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mime];
		res.set('Cache-Control', 'no-store');
		res.set('Content-Type', mime);
		res.set('Content-Disposition', `attachment; filename="verification-${req.params.side}.${extension}"`);
		res.set('X-Content-Type-Options', 'nosniff');
		return res.send(bytes);
	} catch (error) { next(error); }
}

module.exports = {
	providerSchema,
	createProvider,
	uploadKycDocument,
	getKycPresignedUrl,
	getProviders,
	matchProviders,
	getProviderById,
	updateProvider,
	getProviderServices,
	addProviderService,
	removeProviderService,
	toggleServiceVisibility,
	deleteProvider,
	getProviderAvailability,
	getKycStatus,
	submitKyc,
	viewKycDocument,
};

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { demoBio, allDemoBios, BIOS, FEMALE_SERVICES, MALE_SERVICES } = require("../utils/bioGenerator");
const { SERVICES } = require("../utils/services");

test("every service has demo bios that differ, fit the form and claim nothing we can't check", () => {
	assert.deepEqual(Object.keys(BIOS).sort(), SERVICES.map(({ slug }) => slug).sort());
	for (const slug of [...FEMALE_SERVICES, ...MALE_SERVICES]) assert.ok(BIOS[slug], slug);
	for (const slug of [...Object.keys(BIOS), "something-new"]) {
		const bios = Array.from({ length: 9 }, (_, n) => demoBio(slug, n));
		if (BIOS[slug]) assert.equal(new Set(bios).size, 9, slug);
		for (const bio of bios) {
			assert.ok(allDemoBios().includes(bio), `${slug}: a script would not recognise this bio`);
			assert.ok(bio.length <= 200, `${slug}: ${bio.length}`);
			assert.doesNotMatch(bio, /certified|licen[sc]ed|government|years|guarantee|5-star|verified|award|undefined/i);
		}
	}
});

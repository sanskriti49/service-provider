// What people type, mapped to the catalogue slugs that answer it.
const ALIASES = {
	"house-cleaning": "cleaner maid cleaning housekeeping deep clean sweeping mopping",
	laundry: "washing clothes ironing dhobi dry clean",
	plumbing: "plumber leak tap pipe drain toilet bathroom blocked geyser",
	"pest-control": "cockroach termite mosquito rats bugs",
	"electrical-repair": "electrician wiring fan light switch socket power",
	"computer-tech-repair": "laptop computer pc wifi printer technician",
	"cooking-help": "cook chef meals kitchen food",
	gardening: "gardener plants lawn garden",
	"moving-help": "movers packers shifting relocation",
	painting: "painter walls paint",
	"appliance-repair": "ac air conditioner fridge refrigerator washing machine microwave tv repair",
	"driver-service": "driver chauffeur car",
	massage: "spa body massage",
	"mens-haircut": "haircut barber hair salon",
	"womens-haircut": "haircut hair salon stylist",
	shaving: "shave beard barber",
	"bridal-makeup": "wedding bride makeup artist",
	mehndi: "henna",
	"nail-studio": "manicure pedicure nails",
	babysitting: "nanny babysitter childcare",
	"child-tutoring": "tutor tuition homework teacher",
	nutritionist: "diet dietician",
	"yoga-instructor": "yoga fitness trainer",
};

const normalise = (text) => String(text || "").toLowerCase().replace(/['’]/g, "").trim();

/** Best matches first: name starts with it, name contains it, then everyday words, then description. */
export function matchServices(services, query) {
	const q = normalise(query);
	if (!q) return services;
	const words = q.split(/\s+/);
	const score = (service) => {
		const name = normalise(service.name);
		if (name === q) return 0;
		if (name.startsWith(q)) return 1;
		if (name.includes(q)) return 2;
		const alias = normalise(ALIASES[service.slug]);
		if (alias && words.every((word) => alias.split(" ").some((term) => term.startsWith(word)) || name.includes(word))) return 3;
		if (q.length > 2 && normalise(service.description).includes(q)) return 4;
		return -1;
	};
	return services
		.map((service, index) => ({ service, index, score: score(service) }))
		.filter((entry) => entry.score >= 0)
		.sort((a, b) => a.score - b.score || a.index - b.index)
		.map((entry) => entry.service);
}

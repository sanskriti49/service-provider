/** Panel colour behind each service's drawing in public/images/town. */
const PANELS = {
	"bg-azure": ["house-cleaning", "painting", "nutritionist", "mens-haircut", "waxing"],
	"bg-mint": ["plumbing", "cooking-help", "driver-service", "child-tutoring", "womens-hair-spa", "shaving", "facial", "any-service"],
	"bg-lilac": ["electrical-repair", "moving-help", "laundry", "womens-haircut", "makeup", "massage"],
	"bg-butter": ["appliance-repair", "gardening", "babysitting", "mens-hair-spa", "eyebrow-threading", "nail-studio"],
	"bg-coral": ["computer-tech-repair", "pest-control", "yoga-instructor", "bridal-makeup", "mehndi"],
};
const PANEL_FOR = Object.fromEntries(Object.entries(PANELS).flatMap(([panel, slugs]) => slugs.map((slug) => [slug, panel])));

export const slugify = (name = "") => name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Drawing and panel colour for a service. Services we haven't drawn keep the photo an admin uploaded. */
export function serviceArt(service) {
	const slug = service?.slug || slugify(service?.name || service?.service_name);
	if (PANEL_FOR[slug]) return { src: `/images/town/${slug}.webp`, panel: PANEL_FOR[slug], drawn: true };
	if (service?.image_url) return { src: service.image_url, panel: "bg-mist", drawn: false };
	return { src: "/images/town/any-service.webp", panel: "bg-mint", drawn: true };
}

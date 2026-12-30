/** Panel colour behind each service's drawing in public/images/town. */
const PANELS = {
	"bg-azure": ["electrical-repair", "moving-help", "driver-service", "babysitting", "womens-haircut", "shaving", "facial", "massage"],
	"bg-sage": ["house-cleaning", "computer-tech-repair", "gardening", "laundry", "nutritionist", "mens-hair-spa", "eyebrow-threading", "waxing"],
	"bg-butter": ["cooking-help", "child-tutoring", "mens-haircut", "makeup", "mehndi", "any-service"],
	"bg-peach": ["plumbing", "appliance-repair", "painting", "pest-control", "yoga-instructor", "womens-hair-spa", "bridal-makeup", "nail-studio"],
};
const PANEL_FOR = Object.fromEntries(Object.entries(PANELS).flatMap(([panel, slugs]) => slugs.map((slug) => [slug, panel])));

export const slugify = (name = "") => name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Drawing and panel colour for a service. Services we haven't drawn keep the photo an admin uploaded. */
export function serviceArt(service) {
	const slug = service?.slug || slugify(service?.name || service?.service_name);
	if (PANEL_FOR[slug]) return { src: `/images/town/${slug}.webp`, panel: PANEL_FOR[slug], drawn: true };
	if (service?.image_url) return { src: service.image_url, panel: "bg-mist", drawn: false };
	return { src: "/images/town/any-service.webp", panel: "bg-butter", drawn: true };
}

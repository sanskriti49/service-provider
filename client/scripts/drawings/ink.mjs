// Drawing primitives for the TaskGenie town: flat colour, a wobbly ink line and hatched shade,
// matching public/images/hero-pattern.webp. Coordinates are on a 480 x 360 canvas.
export const K = {
	ink: "#2c2160", white: "#ffffff", cream: "#fff4dc", mint: "#8fe3c5", green: "#3fb58a", coral: "#fbb3a2", red: "#ea7463",
	butter: "#fde08a", gold: "#f0b548", lilac: "#cdb5f0", violet: "#7f52d3", sky: "#bfe6f3", blue: "#6ea8da", tan: "#d6c3a5", brown: "#b07d59",
};
let n = 0;
/** A shape with fill, hatched shade on its right edge, and an ink outline. o.s = shade depth, o.w = line width. */
export const p = (d, fill = K.white, { s = 12, w = 4.5 } = {}) => {
	const id = `s${n++}`;
	const shade = s ? `<mask id="m${id}" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1500" height="1500"><rect x="-500" y="-500" width="1500" height="1500" fill="#fff"/><path d="${d}" fill="#000" transform="translate(${-s} ${-s * 0.35})"/></mask>
<g mask="url(#m${id})"><rect x="-500" y="-500" width="1500" height="1500" fill="${K.ink}" opacity=".1"/><rect x="-500" y="-500" width="1500" height="1500" fill="url(#hatch)"/></g>` : "";
	return `<clipPath id="c${id}"><path d="${d}"/></clipPath><g clip-path="url(#c${id})"><path d="${d}" fill="${fill}"/>${shade}</g><path d="${d}" fill="none" stroke="${K.ink}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
};
export const r = (x, y, w, h, q, fill, o) => p(`M${x + q} ${y}H${x + w - q}Q${x + w} ${y} ${x + w} ${y + q}V${y + h - q}Q${x + w} ${y + h} ${x + w - q} ${y + h}H${x + q}Q${x} ${y + h} ${x} ${y + h - q}V${y + q}Q${x} ${y} ${x + q} ${y}Z`, fill, o);
export const e = (x, y, a, b, fill, o) => p(`M${x - a} ${y}A${a} ${b} 0 1 1 ${x + a} ${y}A${a} ${b} 0 1 1 ${x - a} ${y}Z`, fill, o);
export const c = (x, y, a, fill, o) => e(x, y, a, a, fill, o);
/** Ink line only. */
export const l = (d, w = 3.5, stroke = K.ink) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** Fill only. */
export const f = (d, fill, op = 1) => `<path d="${d}" fill="${fill}" opacity="${op}"/>`;
export const g = (t, ...kids) => `<g transform="${t}">${kids.join("")}</g>`;
/** A cloud from overlapping circles: [x, y, radius]. */
export const cloud = (balls, base) => balls.map(([x, y, a]) => `<circle cx="${x}" cy="${y}" r="${a}" fill="#fff" stroke="#b9a6e6" stroke-width="6"/>`).join("")
	+ balls.map(([x, y, a]) => `<circle cx="${x}" cy="${y}" r="${a}" fill="#fff"/>`).join("")
	+ (base ? `<rect x="-20" y="${base}" width="520" height="200" fill="#fff"/>` : "");
/** The cloud bank every service landmark stands in; it runs into the white card below. */
export const bank = (v = 0) => cloud([[10, 330 - v, 44], [82, 346, 40], [150, 352, 34], [212, 350, 38], [290, 354, 34], [352, 344, 42], [430, 330 + v, 50], [490, 336, 40]], 344);
/** A free-standing cloud for scenes that sit on the page itself. */
export const island = () => cloud([[96, 312, 26], [146, 306, 34], [204, 316, 32], [262, 312, 34], [322, 306, 36], [378, 314, 27]]) + `<rect x="96" y="306" width="282" height="32" rx="14" fill="#fff"/>`;
export const star = (x, y, a, fill = K.butter) => p(Array.from({ length: 10 }, (_, i) => { const q = i % 2 ? a * 0.45 : a, t = (i * Math.PI) / 5 - Math.PI / 2; return `${i ? "L" : "M"}${(x + q * Math.cos(t)).toFixed(1)} ${(y + q * Math.sin(t)).toFixed(1)}`; }).join("") + "Z", fill, { s: a / 4, w: 3.5 });
export const bubble = (x, y, a) => `<circle cx="${x}" cy="${y}" r="${a}" fill="#fff" fill-opacity=".75" stroke="${K.ink}" stroke-width="3"/>` + l(`M${x - a * 0.55} ${y - a * 0.1}Q${x - a * 0.5} ${y - a * 0.55} ${x - a * 0.1} ${y - a * 0.6}`, 2.5);
export const bird = (x, y, a = 9) => l(`M${x - a} ${y - a / 2}Q${x - a / 3} ${y - a} ${x} ${y}Q${x + a / 3} ${y - a} ${x + a} ${y - a / 2}`, 2.8);
export const balloon = (x, y, a, main = K.coral, band = K.butter) => p(`M${x} ${y - a}C${x + a * 1.25} ${y - a} ${x + a * 1.2} ${y + a * 0.3} ${x + a * 0.25} ${y + a * 1.05}H${x - a * 0.25}C${x - a * 1.2} ${y + a * 0.3} ${x - a * 1.25} ${y - a} ${x} ${y - a}Z`, main, { s: a / 4, w: 3.6 })
	+ p(`M${x} ${y - a}C${x + a * 0.5} ${y - a * 0.7} ${x + a * 0.45} ${y + a * 0.4} ${x + a * 0.1} ${y + a * 1.05}H${x - a * 0.1}C${x - a * 0.45} ${y + a * 0.4} ${x - a * 0.5} ${y - a * 0.7} ${x} ${y - a}Z`, band, { s: 0, w: 2.6 })
	+ l(`M${x - a * 0.2} ${y + a * 1.05}L${x - a * 0.16} ${y + a * 1.35}M${x + a * 0.2} ${y + a * 1.05}L${x + a * 0.16} ${y + a * 1.35}`, 2.5) + r(x - a * 0.2, y + a * 1.35, a * 0.4, a * 0.3, 3, K.brown, { s: 3, w: 3 });
/** A gabled house: x,y is the bottom-left corner. */
export const house = (x, y, w, h, wall, roof, door = true) => p(`M${x} ${y}V${y - h}L${x + w / 2} ${y - h - w * 0.55}L${x + w} ${y - h}V${y}Z`, wall, { s: w * 0.16 })
	+ p(`M${x - w * 0.12} ${y - h + w * 0.1}L${x + w / 2} ${y - h - w * 0.68}L${x + w * 1.12} ${y - h + w * 0.1}L${x + w * 1.02} ${y - h + w * 0.2}L${x + w / 2} ${y - h - w * 0.42}L${x - w * 0.02} ${y - h + w * 0.2}Z`, roof, { s: 5 })
	+ (door ? p(`M${x + w * 0.36} ${y}V${y - h * 0.42}Q${x + w * 0.5} ${y - h * 0.62} ${x + w * 0.64} ${y - h * 0.42}V${y}Z`, K.violet, { s: 5, w: 3.5 }) + c(x + w / 2, y - h * 0.96, w * 0.1, K.butter, { s: 3, w: 3.5 }) : "");
export const svg = (body, w = 480, h = 360) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>
<pattern id="hatch" width="6.5" height="6.5" patternUnits="userSpaceOnUse" patternTransform="rotate(38)"><path d="M0 0V6.5" stroke="${K.ink}" stroke-width="2.3"/></pattern>
<filter id="wobble" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".022" numOctaves="2" seed="7" result="a"/><feDisplacementMap in="SourceGraphic" in2="a" scale="7" xChannelSelector="R" yChannelSelector="G" result="b"/><feTurbulence type="fractalNoise" baseFrequency=".35" numOctaves="1" seed="3" result="d"/><feDisplacementMap in="b" in2="d" scale="2.2" xChannelSelector="R" yChannelSelector="G"/></filter></defs><g filter="url(#wobble)">${body}</g></svg>`;

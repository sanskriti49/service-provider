// The shared pen for every TaskGenie drawing, made to sit beside the painted lamp: a fine aubergine line,
// a shadow plane from light on the left, and short hatching. Flat colour only.
export const INK = "#2b1145";
export const C = { teal: "#1f7a6d", tealDark: "#17655a", tealLight: "#3a9686", gold: "#f7b733", goldDark: "#dd9620", cream: "#fff3da", stone: "#e9dcc0", tomato: "#e5533d", clay: "#d8734a", leaf: "#4fa35b", leafDark: "#2f7f4c", lime: "#a9cf5e", butter: "#ffd873", wood: "#c98a4b", woodDark: "#a96c34", steel: "#cfdde2", sky: "#bfe4ee", white: "#fffdf7", orange: "#f0913a" };
/** Default shadow depth and line width; each file sets its own for its canvas size. */
export const pen = { s: 16, w: 5 };
let n = 0;
let seed = 11;
export const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
export const BIG = 'x="-200" y="-200" width="2000" height="2000"';
/** A filled, inked shape. s = depth of the shadow plane on its right and lower side. */
export const p = (d, fill, { s = pen.s, w = pen.w, hatch = true, extra = "" } = {}) => {
	const id = `r${n++}`;
	const shade = s ? `<mask id="m${id}" maskUnits="userSpaceOnUse" ${BIG}><rect ${BIG} fill="#fff"/><path d="${d}" fill="#000" transform="translate(${-s} ${-s * 0.45})"/></mask><g mask="url(#m${id})"><rect ${BIG} fill="${INK}" opacity=".16"/>${hatch ? `<rect ${BIG} fill="url(#hatch)" opacity=".55"/>` : ""}</g>` : "";
	return `<clipPath id="c${id}"><path d="${d}"/></clipPath><g clip-path="url(#c${id})"><path d="${d}" fill="${fill}"/>${shade}${extra}</g>${w ? `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>` : ""}`;
};
export const box = (x, y, w, h, q = 0) => `M${x + q} ${y}H${x + w - q}Q${x + w} ${y} ${x + w} ${y + q}V${y + h - q}Q${x + w} ${y + h} ${x + w - q} ${y + h}H${x + q}Q${x} ${y + h} ${x} ${y + h - q}V${y + q}Q${x} ${y} ${x + q} ${y}Z`;
export const oval = (x, y, a, b = a) => `M${x - a} ${y}A${a} ${b} 0 1 1 ${x + a} ${y}A${a} ${b} 0 1 1 ${x - a} ${y}Z`;
export const l = (d, w = pen.w * 0.8, c = INK, o = 1) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"/>`;
export const f = (d, c, o = 1) => `<path d="${d}" fill="${c}" opacity="${o}"/>`;
export const g = (t, ...kids) => `<g transform="${t}">${kids.join("")}</g>`;
export const many = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join("");
export const shadow = (x, y, a, b = a * 0.13) => f(oval(x, y, a, b), INK, 0.26);

export const leaf = (x, y, t, a, fill = C.leaf) => g(`translate(${x} ${y}) rotate(${t}) scale(${a})`, p("M0 0C34 -26 40 -78 0 -124C-40 -78 -34 -26 0 0Z", fill, { s: 13, w: pen.w * 0.9 / a, hatch: false }), l("M0 -6V-100M0 -34L15 -52M0 -34L-15 -52M0 -62L13 -80M0 -62L-13 -80", pen.w * 0.52 / a, INK, 0.7));
export const pot = (x, y, w, h, fill = C.clay) => p(`M${x - w / 2} ${y - h}H${x + w / 2}L${x + w * 0.36} ${y}H${x - w * 0.36}Z`, fill) + p(box(x - w * 0.57, y - h - 6, w * 1.14, h * 0.24, 6), fill);
export const daisy = (x, y, a, fill = C.white) => many(8, (i) => g(`translate(${x} ${y}) rotate(${i * 45})`, p(oval(0, -a * 0.68, a * 0.25, a * 0.42), fill, { s: 0, w: pen.w * 0.6 }))) + p(oval(x, y, a * 0.3), C.gold, { s: pen.s * 0.25, w: pen.w * 0.6, hatch: false });
/** Short, uneven strokes that suggest a surface without outlining it. */
export const grain = (x, y, w, h, count, color, o = 0.4) => many(count, () => { const a = rnd(x, x + w), b = rnd(y, y + h), q = rnd(24, 90); return l(`M${a.toFixed(0)} ${b.toFixed(0)}q${(q / 2).toFixed(0)} ${rnd(-3, 3).toFixed(1)} ${q.toFixed(0)} 0`, 3, color, o); });
const h9 = (k) => Math.max(k, 0.6);
/** k scales the hand wobble: 1 for the 1400-unit rooms, less for smaller canvases. */
export const svg = (body, w, h, k = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>
<pattern id="hatch" width="${9 * h9(k)}" height="${9 * h9(k)}" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><path d="M0 0V${9 * h9(k)}" stroke="${INK}" stroke-width="${1.8 * h9(k)}"/></pattern>
<filter id="hand" x="0" y="0" width="100%" height="100%"><feTurbulence stitchTiles="stitch" type="fractalNoise" baseFrequency="${0.012 / k}" numOctaves="2" seed="4" result="a"/><feDisplacementMap in="SourceGraphic" in2="a" scale="${9 * k}" xChannelSelector="R" yChannelSelector="G" result="b"/><feTurbulence stitchTiles="stitch" type="fractalNoise" baseFrequency="${0.09 / Math.sqrt(k)}" numOctaves="2" seed="9" result="c"/><feDisplacementMap in="b" in2="c" scale="${2.6 * k}" xChannelSelector="R" yChannelSelector="G"/></filter></defs><g filter="url(#hand)">${body}</g></svg>`;

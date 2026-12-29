// Renders the town drawings to public/images/town. Run: node client/scripts/drawings/build.mjs
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { svg, bank } from "./ink.mjs";
import services from "./services.mjs";
import { scenes, shop, skyline, van, home, tall, balloons } from "./scenes.mjs";

const out = fileURLToPath(new URL("../../public/images/town/", import.meta.url));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const jobs = [
	...Object.entries(services).map(([name, body]) => [name, svg(body + bank()), 480, 360, 1.5]),
	...Object.entries(scenes).map(([name, body]) => [`scene-${name}`, svg(body), 480, 360, 1.4]),
	["shop", svg(shop, 720, 560), 720, 560, 1.6],
	["skyline", svg(skyline, 1200, 220), 1200, 220, 1.6],
	["van", svg(van, 162, 116), 162, 116, 2],
	["tall", svg(tall, 640, 900), 640, 900, 1.6],
	...balloons.map((body, i) => [`balloon-${i + 1}`, svg(body, 120, 170), 120, 170, 2]),
	["home", svg(home, 126, 116), 126, 116, 2],
];
const page = await browser.newPage();
await page.goto("about:blank");
const { writeFileSync } = await import("node:fs");
for (const [name, source, w, h, scale] of jobs) {
	const data = await page.evaluate(async ({ source, w, h, scale }) => {
		const image = new Image();
		image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source.replace(`width="${w}" height="${h}"`, `width="${w * scale}" height="${h * scale}"`))}`;
		await image.decode();
		const canvas = Object.assign(document.createElement("canvas"), { width: w * scale, height: h * scale });
		canvas.getContext("2d").drawImage(image, 0, 0);
		return canvas.toDataURL("image/webp", 0.86).split(",")[1];
	}, { source, w, h, scale });
	writeFileSync(`${out}${name}.webp`, Buffer.from(data, "base64"));
}
await browser.close();
console.log(`${jobs.length} drawings written to public/images/town`);

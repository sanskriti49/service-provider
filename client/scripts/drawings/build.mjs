// Renders every TaskGenie drawing to public/images. Run: node client/scripts/drawings/build.mjs [part of a name]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { svg } from "./pen.mjs";
import services from "./services.mjs";
import { scenes, shop, fence, van, home, balloons } from "./scenes.mjs";
import { frontDoor, workbench, window_ } from "./rooms.mjs";

const out = fileURLToPath(new URL("../../public/images/", import.meta.url));
const draw = (name, body, w, h, scale, wobble) => ({ name, width: w * scale, height: h * scale, src: `data:image/svg+xml;base64,${Buffer.from(svg(body, w, h, wobble)).toString("base64")}` });
const jobs = [
	draw("rooms/front-door", frontDoor, 1400, 1400, 1, 1),
	draw("rooms/workbench", workbench, 1400, 1400, 1, 1),
	draw("rooms/window", window_, 900, 500, 1.5, 1),
	...Object.entries(services).map(([name, body]) => draw(`town/${name}`, body, 480, 360, 2, 0.55)),
	...Object.entries(scenes).map(([name, body]) => draw(`town/scene-${name}`, body, 480, 360, 2, 0.55)),
	draw("town/shop", shop, 720, 560, 1.6, 0.6),
	draw("town/skyline", fence, 1200, 220, 1.6, 0.4),
	draw("town/van", van, 162, 116, 2, 0.2),
	draw("town/home", home, 126, 116, 2, 0.2),
	...balloons.map((body, i) => draw(`town/balloon-${i + 1}`, body, 120, 170, 2, 0.2)),
	{ name: "taskgenie-lamp-800", width: 800, height: 800, src: `data:image/png;base64,${readFileSync(`${out}taskgenie-lamp-source.png`).toString("base64")}` },
].filter(({ name }) => name.includes(process.argv[2] || ""));

for (const folder of ["rooms", "town"]) mkdirSync(out + folder, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const queue = [...jobs];
await Promise.all(Array.from({ length: 4 }, async () => {
	const page = await browser.newPage();
	while (queue.length) {
		const { name, ...job } = queue.shift();
		const data = await page.evaluate(async ({ src, width, height }) => {
			const image = Object.assign(new Image(), { src });
			await image.decode();
			const canvas = Object.assign(document.createElement("canvas"), { width, height });
			const context = canvas.getContext("2d");
			context.imageSmoothingQuality = "high";
			context.drawImage(image, 0, 0, width, height);
			return canvas.toDataURL("image/webp", 0.82).split(",")[1];
		}, job);
		writeFileSync(`${out}${name}.webp`, Buffer.from(data, "base64"));
	}
}));
await browser.close();
console.log(`${jobs.length} drawings written to public/images`);

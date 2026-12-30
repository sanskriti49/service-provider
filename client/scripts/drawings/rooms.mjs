// The three full pictures: the front door (sign in), the workbench (sign up) and the window (dashboard).
import { C, INK, pen, p, box, oval, l, f, g, many, rnd, shadow, leaf, pot, daisy, grain } from "./pen.mjs";

Object.assign(pen, { s: 16, w: 5 });

/* ---- Sign in: home again. A marigold door in a teal clapboard wall. ---- */
const boards = f("M-60 -60H1460V1460H-60Z", C.teal) + many(20, (i) => l(`M-60 ${60 + i * 66}q350 ${rnd(-4, 4).toFixed(1)} 760 0t760 0`, 3.5, C.tealDark) + l(`M${rnd(0, 700).toFixed(0)} ${65 + i * 66}h${rnd(160, 420).toFixed(0)}`, 2.5, C.tealLight, 0.55));
const doorArch = (x, y, w, h) => `M${x} ${y + h}V${y + w / 2}A${w / 2} ${w / 2} 0 0 1 ${x + w} ${y + w / 2}V${y + h}Z`;
const fanlight = p("M512 610A188 188 0 0 1 888 610Z", C.butter, { s: 0 }) + [-60, -30, 0, 30, 60].map((t) => l(`M700 610L${(700 + 188 * Math.sin((t * Math.PI) / 180)).toFixed(0)} ${(610 - 188 * Math.cos((t * Math.PI) / 180)).toFixed(0)}`, 9, C.cream) ).join("") + l("M512 610A188 188 0 0 1 888 610Z", 5) + p("M640 610A60 60 0 0 1 760 610Z", C.orange, { s: 8 });
const panel = (x, y, w, h) => p(box(x, y, w, h, 6), C.gold, { s: 0, w: 4 }) + f(`M${x + 4} ${y + 4}H${x + w - 4}L${x + w - 16} ${y + 16}H${x + 16}V${y + h - 16}L${x + 4} ${y + h - 4}Z`, INK, 0.17) + l(box(x + 16, y + 16, w - 32, h - 32, 3), 2.6, INK, 0.75);
const lantern = p(box(1034, 440, 36, 48, 8), C.tomato, { s: 6 }) + l("M1052 488V524", 8) + p("M1014 546L1030 520H1074L1090 546Z", C.tomato, { s: 8 }) + p("M1020 546H1084L1074 650H1030Z", C.butter, { s: 8 }) + l("M1052 546V650", 3) + p(box(1026, 650, 52, 13, 4), C.tomato, { s: 5 });
const sashWindow = p(box(96, 500, 250, 330, 6), C.cream, { s: 12 }) + p(box(118, 522, 206, 286, 3), C.sky, { s: 0, w: 4 }) + f("M120 524H200Q196 640 124 700Z", C.white) + f("M322 524H242Q246 640 320 700Z", C.white) + l("M200 524Q196 640 124 700M242 524Q246 640 320 700", 3) + l("M118 664H324M221 522V808", 8, C.cream) + l("M118 659H324M118 669H324", 2.4) + p(box(80, 826, 282, 52, 5), C.wood, { s: 10 }) + [112, 160, 214, 268, 322].map((x, i) => leaf(x, 834, [-22, 8, -6, 14, 24][i], 0.5, i % 2 ? C.lime : C.leaf)).join("") + daisy(142, 776, 28) + daisy(236, 762, 31, C.butter) + daisy(302, 782, 27);
const vine = l("M1232 1220C1180 1040 1270 960 1216 800C1180 690 1258 620 1236 500", 7, C.lime) + [[1212, 1130, -70], [1226, 1070, 62], [1218, 1000, -58], [1240, 940, 70], [1230, 880, -64], [1212, 800, 58], [1206, 740, -70], [1226, 670, 66], [1234, 610, -60], [1240, 540, 52], [1236, 504, -8], [1234, 1180, 66], [1222, 1100, -52], [1236, 970, 48], [1236, 910, 66], [1220, 840, -48], [1206, 770, 50], [1214, 700, -40], [1236, 640, 40], [1238, 574, -40]].map(([x, y, t], i) => leaf(x, y, t, 0.62, i % 3 ? C.leaf : C.lime)).join("");
const boot = (x, fill) => p(`M${x} 1072H${x + 62}V1156Q${x + 66} 1168 ${x + 96} 1172Q${x + 112} 1178 ${x + 110} 1204H${x}Z`, fill, { s: 12 }) + p(box(x - 5, 1060, 72, 22, 6), C.cream, { s: 6 });
export const frontDoor = boards + sashWindow
	+ p(doorArch(462, 376, 476, 824), C.cream, { s: 18 }) + p(doorArch(496, 410, 408, 790), C.goldDark, { s: 0 }) + fanlight
	+ p(box(512, 622, 376, 578, 2), C.gold, { s: 14 }) + panel(540, 650, 146, 212) + panel(714, 650, 146, 212) + panel(540, 950, 146, 214) + panel(714, 950, 146, 214)
	+ p(oval(552, 906, 17), C.cream, { s: 6 })
	+ lantern + vine
	+ p("M326 1200H1120V1262H326Z", C.stone, { s: 14 }) + p("M262 1262H1184V1336H262Z", C.stone, { s: 14 }) + f("M-60 1336H1460V1460H-60Z", C.tealDark) + l("M-60 1336H1460", 5) + grain(290, 1276, 800, 50, 12, INK, 0.28) + grain(30, 1352, 1300, 36, 18, C.tealLight, 0.6)
	+ p("M520 1190H880L916 1220H484Z", C.tomato, { s: 10 }) + many(9, (i) => l(`M${540 + i * 40} 1196l${(i - 4) * 3} 18`, 3, C.cream))
	+ shadow(700, 1203, 130)
	+ shadow(400, 1202, 78) + [[-34, 0.92], [30, 0.98], [-10, 1.28], [-62, 0.72], [58, 0.76], [12, 1.05]].map(([t, a], i) => leaf(404, 1112, t, a, i % 2 ? C.leaf : C.leafDark)).join("") + pot(404, 1200, 118, 96)
	+ boot(944, C.tomato) + boot(990, C.tomato);

/* ---- Sign up: every trade on one wall. Tools on a rail above a workbench. ---- */
const hammer = p("M-11 -10H11L15 206Q0 218 -15 206Z", C.wood) + p("M-66 -52H34Q66 -50 72 -14Q46 -22 30 -8H-66Z", C.steel, { s: 12 }) + p(box(-84, -60, 26, 60, 5), C.steel, { s: 8 });
const spanner = p("M-14 -14V150Q-44 168 -38 204L-14 188H14L38 204Q44 168 14 150V-14Q46 -32 38 -72L14 -54H-14L-38 -72Q-46 -32 -14 -14Z", C.teal, { s: 12 }) + l("M0 18V122", 5, C.tealLight);
const roller = p(box(-78, -62, 156, 58, 14), C.tomato, { s: 14 }) + l("M78 -34H104V34H0V74", 10) + l("M78 -34H104V34H0V74", 4, C.steel) + p(box(-15, 72, 30, 134, 12), C.gold, { s: 9 });
const shears = p("M-7 92L-38 -62Q-14 -56 9 74Z", C.steel, { s: 8 }) + p("M7 92L38 -62Q14 -56 -9 74Z", C.white, { s: 8 }) + p("M-5 84C-20 118 -62 110 -62 156C-62 206 -8 200 -6 146C-4 122 2 112 9 92Z", C.orange, { s: 9 }) + p(oval(-34, 157, 13, 20), C.butter, { s: 0, w: 4 }) + p("M5 84C20 118 62 110 62 156C62 206 8 200 6 146C4 122 -2 112 -9 92Z", C.orange, { s: 9 }) + p(oval(34, 157, 13, 20), C.butter, { s: 0, w: 4 }) + p(oval(0, 82, 7), C.gold, { s: 0, w: 3.5 });
const whisk = p(box(-13, -60, 26, 104, 12), C.teal, { s: 8 }) + l("M0 44C-66 96 -58 196 0 204C58 196 66 96 0 44M0 44C-34 100 -30 190 0 204C30 190 34 100 0 44M0 44V204", 5);
const hook = (x, body) => l(`M${x} 452V486`, 7) + p(oval(x, 448, 9), C.gold, { s: 0, w: 4 }) + g(`translate(${x} 548)`, body);
const tin = (x, y, w, h, fill, drip = "") => p(box(x, y - h, w, h, 5), C.steel, { s: 16 }) + p(`M${x} ${y - h * 0.78}H${x + w}V${y - h * 0.22}H${x}Z`, fill, { s: 16 }) + p(oval(x + w / 2, y - h, w / 2, 13), fill, { s: 0 }) + drip;
const bench = p("M-60 1190H1460V1254H-60Z", C.wood, { s: 0 }) + grain(0, 1202, 1360, 44, 26, C.woodDark, 0.8) + f("M-60 1257H1460V1460H-60Z", C.teal) + f("M-60 1257H1460V1280H-60Z", INK, 0.22) + [[170, 330], [535, 330], [900, 330]].map(([x, w]) => p(box(x, 1296, w, 170, 8), C.tealLight, { s: 0, w: 4 }) + p(box(x + w / 2 - 42, 1334, 84, 18, 9), C.gold, { s: 5, w: 4 })).join("");
const spray = p("M1092 1190V1050Q1092 1012 1120 1000V972H1160V1000Q1188 1012 1188 1050V1190Z", C.sky, { s: 16 }) + f("M1096 1090H1184V1186H1096Z", C.tealLight, 0.55) + p("M1080 930H1162Q1176 930 1176 946V974H1116V956H1080Z", C.tomato, { s: 8 }) + l("M1110 962Q1100 980 1108 996", 6) + p(box(1066, 926, 18, 24, 4), C.white, { s: 0, w: 4 }) + p(box(1108, 1080, 62, 66, 5), C.white, { s: 0, w: 4 }) + leaf(1139, 1140, 0, 0.4, C.lime);
const wallMarks = many(26, () => { const x = rnd(30, 1370), y = rnd(330, 1120); return l(`M${x.toFixed(0)} ${y.toFixed(0)}l10 -7m4 9l9 -6`, 3, "#e9b745", 0.75); });
export const workbench = f("M-60 -60H1460V1460H-60Z", C.butter) + wallMarks
	+ p(box(150, 396, 1100, 58, 8), C.wood, { s: 0 }) + grain(170, 408, 1000, 36, 16, C.woodDark, 0.8)
	+ hook(224, whisk) + hook(420, hammer) + hook(612, shears) + hook(790, spanner) + hook(980, roller) + hook(1180, g("rotate(0)", p(box(-13, 40, 26, 164, 12), C.tomato, { s: 8 }), p("M-40 -62H40V20Q40 44 0 44T-40 20Z", C.gold, { s: 10 }), l("M-24 -52V14M-8 -54V20M8 -54V20M24 -52V14", 3)))
	+ bench + shadow(700, 1196, 150)
	+ shadow(396, 1194, 130) + tin(296, 1190, 156, 142, C.tomato, p("M330 1050Q332 1112 346 1112T360 1050Z", C.tomato, { s: 0, w: 4 })) + tin(316, 1046, 116, 104, C.teal)
	+ p("M80 1040H250L232 1190H98Z", C.white, { s: 18 }) + l("M86 1040C94 960 236 960 244 1040", 6) + f("M92 1086H242L240 1106H94Z", C.teal) + p("M112 1040Q108 998 146 1004Q160 980 190 998Q226 996 220 1040Z", C.gold, { s: 10 })
	+ shadow(1140, 1194, 84) + spray
	+ shadow(1290, 1194, 90) + [[-28, 0.9], [26, 0.95], [-4, 1.2]].map(([t, a], i) => leaf(1290, 1090, t, a, i % 2 ? C.lime : C.leaf)).join("") + pot(1290, 1190, 120, 106);

/* ---- Dashboard greeting: a slow afternoon at the window. Transparent; 900 x 500. ---- */
const stripe = (x, dir) => { const d = `M${x} 26H${x + dir * 150}C${x + dir * 140} 180 ${x + dir * 96} 250 ${x + dir * 26} 306Q${x + dir * 12} 350 ${x + dir * 20} 402H${x - dir * 22}Q${x - dir * 14} 220 ${x} 26Z`; return p(d, C.white, { s: 0, extra: [18, 62, 106, 146].map((q) => l(`M${x + dir * q} 20C${x + dir * q * 0.95} 170 ${x + dir * q * 0.6} 260 ${x + dir * (q * 0.14)} 410`, 15, C.tomato)).join("") }) + p(box(Math.min(x + dir * -20, x + dir * 42), 298, 62, 20, 9), C.gold, { s: 5, w: 4 }); };
const cat = shadow(560, 424, 150, 12)
	+ p("M676 396C742 398 748 452 722 482C708 498 684 488 694 470C706 448 690 432 652 428Z", C.orange, { s: 8 })
	+ p("M430 424C416 336 500 288 580 298C668 308 706 366 696 424Z", C.orange, { s: 16 }) + l("M590 302Q580 324 588 344M624 312Q612 334 620 356M656 332Q642 350 648 370", 8, "#cf6d1f")
	+ p("M398 338L396 280L436 306Q460 298 482 306L520 278L520 340C526 396 494 420 458 420C420 420 392 392 398 338Z", C.orange, { s: 12 }) + f("M406 298L408 324L426 312ZM511 296L509 324L492 312Z", "#ffcf9a")
	+ l("M449 304V326M463 302V330M477 304V326", 6, "#cf6d1f") + f("M458 372C484 366 496 384 488 400C478 416 440 416 430 400C422 384 434 366 458 372Z", C.cream)
	+ l("M418 358Q429 370 440 358M478 358Q489 370 500 358", 4.5) + p("M450 374H468L459 384Z", C.tomato, { s: 0, w: 3 }) + l("M459 384V392M459 392Q450 402 442 394M459 392Q468 402 476 394", 3.4) + l("M412 382L378 376M412 392L380 398M506 382L540 376M506 392L538 398", 2.6) + p("M470 424C470 404 520 402 524 424Z", C.cream, { s: 0, w: 4 });
export const window_ = p(box(236, 14, 500, 400, 8), C.cream, { s: 16 }) + p(box(264, 40, 444, 366, 3), C.sky, { s: 0, w: 4 })
	+ `<clipPath id="pane"><path d="${box(266, 42, 440, 362)}"/></clipPath><g clip-path="url(#pane)">` + p(oval(546, 124, 30), C.gold, { s: 0, w: 4 }) + many(10, (i) => l(`M${(546 + 40 * Math.cos(i * 0.628)).toFixed(0)} ${(124 + 40 * Math.sin(i * 0.628)).toFixed(0)}L${(546 + 52 * Math.cos(i * 0.628)).toFixed(0)} ${(124 + 52 * Math.sin(i * 0.628)).toFixed(0)}`, 5, C.goldDark)) + p("M240 420V330Q330 262 440 312T730 286V420Z", C.lime, { s: 0, w: 4 }) + p("M352 330V262", C.wood, { s: 0, w: 9 }) + p("M352 282C300 282 292 226 324 212C322 176 384 170 388 206C424 214 416 282 352 282Z", C.leaf, { s: 12 }) + "</g>"
	+ l("M486 40V406M264 206H708", 13, C.cream) + l("M479 40V406M493 40V406M264 199H479M493 199H708M264 213H479M493 213H708", 2.6)
	+ stripe(262, 1) + stripe(710, -1) + p(box(206, 6, 560, 20, 10), C.wood, { s: 6 }) + p(oval(204, 16, 15), C.gold, { s: 5 }) + p(oval(768, 16, 15), C.gold, { s: 5 })
	+ p(box(186, 420, 600, 34, 6), C.cream, { s: 10 }) + cat
	+ [[-30, 0.62], [28, 0.66], [-2, 0.86]].map(([t, a], i) => leaf(274, 350, t, a, i % 2 ? C.lime : C.leaf)).join("") + pot(274, 422, 84, 66, C.teal)
	+ g("translate(806 250)", l("M0 -250V-60", 4), l("M0 -60L-46 0M0 -60L46 0M0 -60V0", 3.5), leaf(-26, 22, 206, 0.62, C.leaf), leaf(24, 22, 156, 0.66, C.lime), leaf(0, 24, 182, 0.86, C.leaf), leaf(-34, 6, -64, 0.5, C.lime), leaf(34, 6, 62, 0.52, C.leaf), leaf(0, 6, 4, 0.5, C.leaf), pot(0, 46, 100, 50, C.gold));

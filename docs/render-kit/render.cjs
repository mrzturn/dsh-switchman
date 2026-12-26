'use strict';
// Render every tab of the dsh-switchman settings page in every interface
// locale and save element screenshots into the repo's docs/assets/tabs/ as
// <tab>-<locale>.png. Kit-only file — the
// package "files" allowlist keeps this directory out of the npm tarball.
//
// Usage:
//   cd docs/render-kit && npm install && node render.cjs
// Prerequisite: a local Chrome (Playwright channel "chrome", with a
// macOS-specific executablePath fallback).
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { chromium } = require('playwright-core');

// Chromium refuses to encode a single bitmap taller than 16384 physical px.
// Every settings tab fits under that cap (see SINGLE_SHOT_MAX_CSS_HEIGHT), so
// each capture is a single shot; the segment stitcher below remains as the
// fallback for taller content. It is dependency-free: it inflates each
// segment's IDAT, unfilters scanlines, concatenates rows, and re-encodes.
function stitchPngVertical(buffers) {
	const inflate = zlib.inflateSync;
	const paeth = (a, b, c) => {
		const p = a + b - c;
		const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
		return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
	};
	const parse = (buf) => {
		if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
		let off = 8, ihdr = null; const idat = [];
		while (off + 8 <= buf.length) {
			const len = buf.readUInt32BE(off);
			const type = buf.toString('ascii', off + 4, off + 8);
			const data = buf.subarray(off + 8, off + 8 + len);
			if (type === 'IHDR') {
				ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], colorType: data[9], interlace: data[12] };
			} else if (type === 'IDAT') idat.push(data);
			else if (type === 'IEND') break;
			off += 12 + len;
		}
		if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0) throw new Error('unsupported PNG (need 8-bit, non-interlaced)');
		const bpp = ihdr.colorType === 6 ? 4 : ihdr.colorType === 2 ? 3 : ihdr.colorType === 4 ? 2 : 1;
		const stride = ihdr.width * bpp;
		const raw = inflate(Buffer.concat(idat));
		const pixels = Buffer.alloc(ihdr.height * stride);
		let pos = 0;
		for (let y = 0; y < ihdr.height; y++) {
			const filter = raw[pos++];
			const row = pixels.subarray(y * stride, (y + 1) * stride);
			raw.copy(row, 0, pos, pos + stride);
			pos += stride;
			const prev = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
			for (let x = 0; x < stride; x++) {
				const a = x >= bpp ? row[x - bpp] : 0;
				const b = prev ? prev[x] : 0;
				const c = prev && x >= bpp ? prev[x - bpp] : 0;
				if (filter === 1) row[x] = (row[x] + a) & 0xff;
				else if (filter === 2) row[x] = (row[x] + b) & 0xff;
				else if (filter === 3) row[x] = (row[x] + ((a + b) >> 1)) & 0xff;
				else if (filter === 4) row[x] = (row[x] + paeth(a, b, c)) & 0xff;
				else if (filter !== 0) throw new Error('bad scanline filter ' + filter);
			}
		}
		return { ...ihdr, bpp, stride, pixels };
	};
	const parts = buffers.map(parse);
	const first = parts[0];
	for (const p of parts) {
		if (p.width !== first.width || p.colorType !== first.colorType) throw new Error('segment shape mismatch');
	}
	const totalHeight = parts.reduce((sum, p) => sum + p.height, 0);
	const merged = Buffer.alloc(totalHeight * first.stride);
	let at = 0;
	for (const p of parts) { p.pixels.copy(merged, at); at += p.pixels.length; }
	const stride1 = first.stride + 1;
	const rawOut = Buffer.alloc(totalHeight * stride1);
	for (let y = 0; y < totalHeight; y++) {
		rawOut[y * stride1] = 0; // filter type None for every row
		merged.copy(rawOut, y * stride1 + 1, y * first.stride, (y + 1) * first.stride);
	}
	const crcTable = [];
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crcTable[n] = c >>> 0;
	}
	const crc32 = (b) => {
		let c = 0xffffffff;
		for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type, data) => {
		const head = Buffer.alloc(8);
		head.writeUInt32BE(data.length, 0);
		head.write(type, 4, 'ascii');
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
		return Buffer.concat([head, data, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(first.width, 0);
	ihdr.writeUInt32BE(totalHeight, 4);
	ihdr[8] = 8; ihdr[9] = first.colorType; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(rawOut, { level: 9 })),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

const VIEWPORT = { width: 1000, height: 900 };
// 8000 CSS px is the hard limit at deviceScaleFactor 2 (16000 physical px,
// under the 16384 cap); lower scales inherit the same conservative cap.
const SINGLE_SHOT_MAX_CSS_HEIGHT = 8000;
const SEGMENT_CSS_HEIGHT = 2000; // 4000 physical px at deviceScaleFactor 2

// Capture [element] into one PNG.
//
// The settings page has sticky chrome (the save bar sticks to the viewport
// bottom). In a 900px-tall viewport a full-page capture bakes that bar into
// the middle of tall tabs, so the single-shot path first grows the viewport to
// the element's height: the bar then rests at its natural place at the bottom.
// Taller content falls back to 2000-CSS-px segments with sticky and fixed
// descendants pinned to static for the same reason.
async function captureStitched(page, element, outFile) {
	await page.evaluate(() => window.scrollTo(0, 0));
	let box = await element.boundingBox();
	if (!box) throw new Error('element has no bounding box');
	if (box.height <= SINGLE_SHOT_MAX_CSS_HEIGHT) {
		await page.setViewportSize({ width: VIEWPORT.width, height: Math.ceil(box.height) });
		await page.waitForTimeout(150);
		box = await element.boundingBox();
		if (!box) throw new Error('element has no bounding box after resize');
		const png = await page.screenshot({
			fullPage: true,
			clip: { x: box.x, y: box.y, width: box.width, height: box.height },
		});
		await page.setViewportSize(VIEWPORT);
		fs.writeFileSync(outFile, png);
		return { segments: 1, width: box.width, cssHeight: box.height };
	}
	const segments = [];
	await page.evaluate((selector) => {
		const root = document.querySelector(selector);
		if (!root) return;
		for (const node of root.querySelectorAll('*')) {
			const { position } = getComputedStyle(node);
			if (position === 'sticky' || position === 'fixed') {
				node.style.setProperty('position', 'static', 'important');
			}
		}
	}, '[data-dsh-switchman="settings"]');
	// fullPage makes clip coordinates document-relative; without it the clip
	// is bounded by the viewport and every segment fails.
	for (let y = 0; y < box.height; y += SEGMENT_CSS_HEIGHT) {
		segments.push(await page.screenshot({
			fullPage: true,
			clip: {
				x: box.x,
				y: box.y + y,
				width: box.width,
				height: Math.min(SEGMENT_CSS_HEIGHT, box.height - y),
			},
		}));
	}
	fs.writeFileSync(outFile, stitchPngVertical(segments));
	return { segments: segments.length, width: box.width, cssHeight: box.height };
}

const KIT = __dirname;
const REPO = path.resolve(KIT, '..', '..');
// Committed captures land in docs/assets/tabs at 1x (about 22 MB for the
// 110-file set; 2x is 52 MB). RENDER_OUT / RENDER_SCALE exist for size
// experiments; screenshots.json and the READMEs reference the defaults only.
const OUT = process.env.RENDER_OUT ? path.resolve(process.env.RENDER_OUT) : path.join(REPO, 'docs', 'assets', 'tabs');
const SCALE = Number(process.env.RENDER_SCALE) || 1;

// Interface locales, one capture set each — the READMEs link them. The root
// screenshots.json is NOT kept in sync: it is the market's curated list
// (registry cap of 8, fixed English subset).
const LOCALES = ['zh', 'en', 'zh-TW', 'ja', 'ko', 'de', 'es', 'fr', 'it', 'pt', 'ru'];
// The settings page has this many tabs; a different count means the page
// changed under the kit and every capture below is suspect.
const EXPECTED_TABS = 12;
// Text that only appears once a tab's own Host route has answered; the
// capture waits for it so the shot never shows a loading state.
const READY_TEXT = { mcp: 'browser-control', skills: 'release-notes', memory: 'demo-project', projects: '/home/demo/api' };

(async () => {
	// Fresh copy of the bundle every run so repo edits are never needed.
	// The copy lands next to page.html (gitignored); page.html loads it by
	// relative src.
	fs.copyFileSync(path.join(REPO, 'client.js'), path.join(KIT, 'client.js'));

	let browser;
	try {
		browser = await chromium.launch({ channel: 'chrome', headless: true });
		console.log('launched chromium via channel "chrome"');
	} catch (error) {
		console.error('channel "chrome" launch failed:', error.message);
		browser = await chromium.launch({
			executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
			headless: true,
		});
		console.log('launched chromium via explicit executablePath');
	}

	const context = await browser.newContext({
		viewport: VIEWPORT,
		deviceScaleFactor: SCALE,
	});

	const failures = [];
	// Tab labels per locale in tab-bar order (the README gallery captions).
	const tabLabels = {};
	fs.mkdirSync(OUT, { recursive: true });
	for (const locale of LOCALES) {
		const page = await context.newPage();
		const pageErrors = [];
		const consoleErrors = [];
		page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)));
		page.on('console', (message) => {
			if (message.type() === 'error') consoleErrors.push(message.text());
		});
		try {
			await page.goto('file://' + path.join(KIT, 'page.html') + '?locale=' + encodeURIComponent(locale), {
				waitUntil: 'load',
			});
			await page.waitForFunction(
				() => document.querySelectorAll('[data-dsh-switchman="settings"] section').length >= 5,
				null,
				{ timeout: 10000 });
			// The settings tab bar: every tab button whose id ends in -tab-<id>.
			const tabs = await page.$$eval('[role="tab"]', (buttons) =>
				buttons.map((button) => {
					const match = /-tab-(.+)$/.exec(button.id);
					return match ? { id: match[1], label: button.textContent } : null;
				}).filter(Boolean));
			if (tabs.length !== EXPECTED_TABS) throw new Error(`expected ${EXPECTED_TABS} tabs, found ${tabs.length}`);
			tabLabels[locale] = Object.fromEntries(tabs.map(({ id, label }) => [id, label]));
			for (const { id } of tabs) {
				const outName = `${id}-${locale}.png`;
				try {
					await page.click(`[role="tab"][id$="-tab-${id}"]`);
					const readyText = READY_TEXT[id];
					if (readyText) {
						// The panel's own Host route has answered (no loading state).
						await page.waitForFunction(
							([tabId, text]) =>
								(document.querySelector(`[role="tabpanel"][id$="-panel-${tabId}"]`)?.textContent ?? '').includes(text),
							[id, readyText],
							{ timeout: 5000 });
					}
					await page.waitForTimeout(400);
					const element = await page.$('[data-dsh-switchman="settings"]');
					if (!element) throw new Error('settings container not found');
					const shot = await captureStitched(page, element, path.join(OUT, outName));
					console.log(
						pageErrors.length > 0 ? 'RENDERED-BUT-PAGEERROR' : 'OK',
						locale, id, '->', outName,
						`(${shot.width}x${shot.cssHeight} css px, ${shot.segments} segment(s))`);
					if (pageErrors.length > 0) {
						failures.push({ locale, tab: id, kind: 'pageerror', errors: [...pageErrors] });
						console.error('  page errors:', JSON.stringify(pageErrors));
					}
				} catch (error) {
					failures.push({ locale, tab: id, kind: 'exception', errors: [String(error?.message ?? error)] });
					console.error('FAIL', locale, id, '-', error?.message ?? error);
				}
			}
		} catch (error) {
			failures.push({ locale, kind: 'exception', errors: [String(error?.message ?? error)] });
			console.error('FAIL', locale, '-', error?.message ?? error);
		}
		if (consoleErrors.length > 0) console.warn(`console errors (${locale}):`, JSON.stringify(consoleErrors));
		await page.close();
	}
	fs.writeFileSync(path.join(KIT, 'tab-labels.json'), JSON.stringify(tabLabels, null, 2) + '\n');
	fs.writeFileSync(path.join(KIT, 'failures.json'), JSON.stringify(failures, null, 2));
	if (failures.length > 0) {
		console.error(`${failures.length} failed capture(s):`, JSON.stringify(failures, null, 2));
		process.exitCode = 1;
	}
	await context.close();
	await browser.close();
})();

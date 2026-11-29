'use strict';
// Render the dsh-switchman settings page in every interface locale and save
// element screenshots into the repo's docs/assets/. Kit-only file — the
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

// Chromium refuses to encode a single bitmap taller than 16384 physical px,
// so tall pages are captured in viewport-sized segments and concatenated
// afterwards. The stitcher below is dependency-free: it inflates each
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

// Capture [element] as vertical segments (each well under Chromium's 16384px
// bitmap cap) and stitch them into one PNG.
async function captureStitched(page, element, outFile) {
	const box = await element.boundingBox();
	if (!box) throw new Error('element has no bounding box');
	const SEGMENT_CSS_HEIGHT = 2000; // 4000 physical px at deviceScaleFactor 2
	const segments = [];
	await page.evaluate(() => window.scrollTo(0, 0));
	// fullPage makes clip coordinates document-relative; without it the clip
	// is bounded by the 900px viewport and every segment fails.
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
const OUT = path.join(REPO, 'docs', 'assets');

// [locale query param, output filename] — keep in sync with screenshots.json.
const TARGETS = [
	['auto', 'conf-interface.png'],
	['en', 'conf-interface-en.png'],
	['zh-TW', 'conf-interface-zh-TW.png'],
	['ja', 'conf-interface-ja.png'],
	['ko', 'conf-interface-ko.png'],
	['de', 'conf-interface-de.png'],
	['es', 'conf-interface-es.png'],
	['fr', 'conf-interface-fr.png'],
	['it', 'conf-interface-it.png'],
	['pt', 'conf-interface-pt.png'],
	['ru', 'conf-interface-ru.png'],
];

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
		viewport: { width: 1000, height: 900 },
		deviceScaleFactor: 2,
	});

	const failures = [];
	for (const [locale, outName] of TARGETS) {
		const page = await context.newPage();
		const pageErrors = [];
		const consoleErrors = [];
		page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)));
		page.on('console', (message) => {
			if (message.type() === 'error') consoleErrors.push(message.text());
		});
		try {
			await page.goto(
				'file://' + path.join(KIT, 'page.html') + '?locale=' + encodeURIComponent(locale),
				{ waitUntil: 'load' },
			);
			await page.waitForFunction(
				() => document.querySelectorAll('[data-dsh-switchman="settings"] section').length >= 5,
				null,
				{ timeout: 10000 },
			);
			await page.waitForTimeout(400); // let fonts and late effects settle
			const element = await page.$('[data-dsh-switchman="settings"]');
			if (!element) throw new Error('settings container not found');
						const shot = await captureStitched(page, element, path.join(OUT, outName));
			console.log('  stitched', shot.segments, 'segment(s),', shot.width + 'x' + shot.cssHeight, 'css px');
			const status = pageErrors.length > 0 ? 'RENDERED-BUT-PAGEERROR' : 'OK';
			console.log(status, locale, '->', outName);
			if (pageErrors.length > 0) {
				failures.push({ locale, outName, kind: 'pageerror', errors: pageErrors });
				for (const e of pageErrors) console.error('  pageerror:', e);
			}
		} catch (error) {
			failures.push({
				locale,
				outName,
				kind: 'exception',
				errors: [error.message, ...pageErrors],
			});
			console.error('FAIL', locale, '-', error.message);
			for (const e of pageErrors) console.error('  pageerror:', e);
		}
		if (consoleErrors.length > 0) {
			console.warn('console errors for', locale + ':', consoleErrors.join(' | '));
		}
		await page.close();
	}

	await browser.close();
	fs.writeFileSync(path.join(KIT, 'failures.json'), JSON.stringify(failures, null, 2));
	console.log('done;', failures.length, 'failure(s)');
	process.exit(failures.length > 0 ? 1 : 0);
})().catch((error) => {
	console.error('driver crashed:', error);
	process.exit(2);
});

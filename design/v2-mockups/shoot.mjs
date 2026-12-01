import { createRequire } from 'node:module';
const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const b = await puppeteer.launch({ headless:'new', executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const p = await b.newPage(); await p.setViewport({ width:393, height:852, deviceScaleFactor:3 });
for (const t of ['a']) for (const s of ['progress']) { await p.goto(`file:///Users/ryanlarocca/Projects/physiq-app/design/v2-mockups/mock.html?t=${t}&s=${s}`); await p.screenshot({ path:`/Users/ryanlarocca/Projects/physiq-app/design/v2-mockups/v2-${t}-${s}.png` }); }
await b.close(); console.log('done');

// Optional local verification with an already-installed Chrome. No npm dependencies/downloads.
// Synthetic data is intercepted in browser memory only; production JSON is not modified.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pandalMarkers } from '../site/map-host.mjs';
import { directionsURL } from '../site/global-puja.mjs';

const root = resolve(import.meta.dirname, '..');
const origin = process.env.FOOD_SMOKE_ORIGIN || 'http://127.0.0.1:8000';
assert.match(origin, /^https?:\/\/127\.0\.0\.1:\d+$/);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
assert.ok(existsSync(chrome), 'This optional smoke test requires an already-installed Chrome.');
const cache = resolve(root, '.cache/browser-smoke');
mkdirSync(cache, { recursive: true });
const profile = mkdtempSync(resolve(cache, 'profile-'));
const processChrome = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-extensions', '--disable-breakpad', '--disable-crash-reporter',
  '--disable-domain-reliability', '--metrics-recording-only',
  '--mute-audio', // Exercise real decoding/playback without playing through the operator's speakers.
  ...(origin.startsWith('https:') ? ['--allow-insecure-localhost'] : []),
  '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  `--disk-cache-dir=${cache}/disk`, 'about:blank',
], { stdio: 'ignore', env: { ...process.env, TMPDIR: resolve(root, '.cache/tmp'),
  XDG_CACHE_HOME: cache, CHROME_CONFIG_HOME: cache } });
let socket;
let nextId = 0;
const requests = new Map();
const runtimeErrors = [];
let mapScriptLoads = 0; let placesRequests = 0; let osmRequests = 0;
let dhaakRequests = 0; let dhaakVideoRequests = 0;
const counterRequests = [];
let intercept = false; let foodFixture = false; let mapFixture = false;
const osmFixture = JSON.parse(readFileSync(resolve(root, 'site/data/osm_food.json'), 'utf8'));
const template = osmFixture.pois.find(p => p.name);
osmFixture.pois = Array.from({ length: 30 }, (_, i) => ({ ...template,
  poi_id: `osm:node:${900000 + i}`, osm_type: 'node', osm_id: 900000 + i,
  name: `Fixture food ${i}`, source_url: `https://www.openstreetmap.org/node/${900000 + i}` }));
osmFixture.associations = osmFixture.pois.map((p, i) => ({ pandal_id: 'bagbazar-sarbojanin',
  poi_id: p.poi_id, provider: 'osm', distance_m: i + 1, source_snapshot: osmFixture.snapshot_id }));
const original = JSON.parse(readFileSync(resolve(root, 'site/data/events.json'), 'utf8'));
const pujaRecords = JSON.parse(readFileSync(resolve(root, 'site/data/pandals.json'), 'utf8')).records;
const regionCount = region => pujaRecords.filter(p => p.region_id === region).length;
const markerIDs = region => pandalMarkers(pujaRecords.filter(p => !region || p.region_id === region)).map(m => m.id);
const californiaCount = regionCount('california');
const at = '2026-01-03T00:00:00Z';
const makeRow = (id, area, name) => ({
  event_id: id, is_fixture: false, context_notice: original.context_notice,
  display_summary: `Source reports an inspection involving ${name} in ${area}.`,
  reported_fact: { event_date: '2026-01-02', area, district: null,
    establishment_name: name, establishment_type: null,
    reported_observation: 'Synthetic inspection fixture.', reported_action: 'Samples collected.',
    reported_quantity: null, reported_authority: null, legal_finding_status: 'unknown', formal_finding: null,
    evidence: { reported_observation: { source_url: 'https://example.org/fixture', quote: 'Synthetic inspection fixture.' } } },
  derived_context: { normalized_area: area, action_category: 'not reported',
    action_category_source: null, action_category_method: null, action_category_confidence: 'unknown', action_category_reviewed: false,
    establishment_context: 'unknown', establishment_context_source: null, establishment_context_method: null,
    establishment_context_confidence: 'unknown', establishment_context_reviewed: false,
    menu_context: 'unknown', menu_context_source: null, menu_context_method: null, menu_context_confidence: 'unknown', menu_context_reviewed: false,
    business_format: 'unknown', business_format_source: null, business_format_method: null, business_format_confidence: 'unknown', business_format_reviewed: false,
    derived_context_sources: [], derived_context_method: 'Synthetic fixture only; no contextual inference.', derived_confidence: 'unknown' },
  sources: [{ source_url: 'https://example.org/fixture', source_title: 'Synthetic browser fixture — not a real article',
    source_publisher: 'Synthetic publisher', source_date: null, source_type: 'official', tier: 'A',
    retrieved_at: at, evidence_quote: 'Synthetic inspection fixture.', evidence_context: 'Synthetic inspection fixture.', text_sha256: 'a'.repeat(64) }],
  verification_status: 'SOURCE VERIFIED', verification_notes: 'Synthetic test only.',
  review: { reviewer: 'fixture', reviewed_at: at, note: 'Synthetic browser test.', all_fields_supported: true, source_context_checked: true },
  llm: { llm_used: false }, record_created_at: at, record_updated_at: at, pipeline_version: '0.2.0',
  history: [{ at, status: 'SOURCE VERIFIED', note: 'Synthetic browser fixture.' }],
});
const fixtureRows = [makeRow('WBFS-aaaaaaaaaaaa', 'Example Area', '<img src=x onerror=alert(1)>'), makeRow('WBFS-bbbbbbbbbbbb', 'Another Area', 'Synthetic Kitchen')];
fixtureRows[0].publication_status = 'active_with_warning';
fixtureRows[0].last_successful_evidence_check_at = at;
const fixtureData = { ...original, record_count: 2, records: fixtureRows };

function command(method, params = {}) {
  if (params.url?.startsWith('http://127.0.0.1:8000')) params = {...params,url:params.url.replace('http://127.0.0.1:8000',origin)};
  if (params.origin === 'http://127.0.0.1:8000') params = {...params,origin};
  const id = ++nextId;
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(new Error(`Timeout: ${method}`)); }, 10000);
    requests.set(id, { resolve: result => { clearTimeout(timer); resolvePromise(result); }, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error('Browser evaluation failed: ' + String(result.exceptionDetails.exception?.description || result.exceptionDetails.text).replace(/AIza[\w-]+/g, '[browser config]'));
  return result.result.value;
}
async function waitFor(expression) {
  for (let i = 0; i < 50; i++) {
    if (await evaluate(expression)) return;
    await delay(100);
  }
  throw new Error(`Condition not reached: ${expression}; errors: ${JSON.stringify(runtimeErrors)}`);
}
async function screenshot(name, full = true) {
  if (process.env.FOOD_LIVE_MAP_SMOKE === '1') return; // Never capture Google map imagery.
  const result = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
  writeFileSync(resolve(cache, name + '.png'), Buffer.from(result.data, 'base64'));
}
async function publicScreenshot(path) {
  const socialOnly = process.env.FOOD_UPDATE_SOCIAL_PREVIEW === '1' && path === 'site/assets/social-preview.png';
  if ((!socialOnly && process.env.FOOD_UPDATE_PREVIEWS !== '1') || process.env.FOOD_LIVE_MAP_SMOKE === '1') return;
  const result = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(resolve(root, path), Buffer.from(result.data, 'base64'));
}
try {
  const portFile = resolve(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await delay(100);
  assert.ok(existsSync(portFile), 'Chrome did not expose its local debugging port.');
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
  socket.onmessage = async ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Network.requestWillBeSent') {
      const url = new URL(message.params.request.url);
      if (url.origin === origin && url.pathname === '/api/visits') counterRequests.push(message.params.request.method);
      if (url.pathname.endsWith('/dhaak.mp3')) { dhaakRequests++; assert.equal(url.origin, origin); }
      if (url.pathname.endsWith('/dhaak-playing.mp4')) { dhaakVideoRequests++; assert.equal(url.origin, origin); }
      if (url.hostname === 'maps.googleapis.com' && url.pathname === '/maps/api/js') mapScriptLoads++;
      if (url.hostname === 'places.googleapis.com' || /searchNearby|place\/nearbysearch/.test(url.pathname)) placesRequests++;
      if (url.hostname.endsWith('openstreetmap.org') || url.hostname.includes('overpass') || url.hostname === 'download.geofabrik.de') osmRequests++;
    }
    if (message.id) {
      const pending = requests.get(message.id);
      if (!pending) return;
      requests.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message)); else pending.resolve(message.result);
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') runtimeErrors.push(message.params.args.map(arg => arg.description || arg.value));
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      if (mapFixture && (request.url.includes('/maps-config.json') || request.url.includes('maps.googleapis.com/maps/api/js'))) {
        const config = request.url.includes('/maps-config.json');
        const body = config ? JSON.stringify({browser_key:'AIza'+'f'.repeat(35)}) : readFileSync(resolve(root,'tests/fixtures/maps_transport_stub.js'),'utf8');
        await command('Fetch.fulfillRequest', {requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:config?'application/json':'text/javascript'}],body:Buffer.from(body).toString('base64')});
        return;
      }
      const payload = foodFixture && new URL(request.url).pathname === '/data/osm_food.json'
        ? osmFixture : intercept && new URL(request.url).pathname === '/data/events.json' ? fixtureData : null;
      if (payload) {
        await command('Fetch.fulfillRequest', { requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify(payload)).toString('base64') });
      } else await command('Fetch.continueRequest', { requestId });
    }
  };
  await command('Page.enable'); await command('Runtime.enable'); await command('Network.enable');
  await command('Network.setCacheDisabled', { cacheDisabled: true });
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/' });
  await waitFor(`document.getElementById('metric-events')?.textContent === '${original.record_count}'`);
  assert.equal(await evaluate("document.querySelector('link[rel=canonical]').href"), 'https://foodpath.nemoneek.com/');
  await waitFor("document.querySelectorAll('#featured-pandals button').length > 0");
  assert.equal(await evaluate("document.querySelector('.identity').getAttribute('aria-label')"), 'FoodPath home');
  assert.equal(await evaluate("document.title"), 'FoodPath · Puja pandals and nearby food');
  assert.equal(await evaluate("document.querySelector('#puja-suggest-action a')?.href || null"),
    process.env.FOOD_SMOKE_FORM_URL || JSON.parse(readFileSync(resolve(root, 'site/repository.json'), 'utf8')).puja_suggest_form_url);
  if (process.env.FOOD_COUNTER_SMOKE === '1') {
    await waitFor("!document.getElementById('site-visits').hidden");
    const count = await evaluate("document.getElementById('site-visits').textContent");
    assert.match(count,/^[\d,]+ site visits and counting$/);
    assert.deepEqual(counterRequests,['POST']);
    await evaluate("document.getElementById('site-visits').scrollIntoView({block:'center'})");
    await screenshot('counter-worker-en',false);
    await command('Page.reload');
    await waitFor("!document.getElementById('site-visits').hidden");
    assert.equal(await evaluate("document.getElementById('site-visits').textContent"),count);
    assert.deepEqual(counterRequests,['POST','GET']);
    await evaluate("sessionStorage.removeItem('foodpath-visit-v1')");
    await command('Page.reload');
    await waitFor("!document.getElementById('site-visits').hidden");
    const nextCount = await evaluate("document.getElementById('site-visits').textContent");
    const number = text => Number(text.match(/^[\d,]+/)[0].replaceAll(',',''));
    assert.equal(number(nextCount),number(count)+1);
    assert.deepEqual(counterRequests,['POST','GET','POST']);
    await command('Page.navigate',{url:origin+'/?lang=bn'});
    await waitFor("!document.getElementById('site-visits').hidden");
    assert.equal(await evaluate("document.getElementById('site-visits').textContent"),`${number(nextCount).toLocaleString('bn-BD')} সাইট ভিজিট — গণনা চলছে`);
    await evaluate("document.getElementById('site-visits').scrollIntoView({block:'center'})");
    await screenshot('counter-worker-bn',false);
    // Faults affect only browser transport. Successful counts still come from the real Worker/DO.
    for (const mode of ['post','all','storage']) {
      await evaluate("sessionStorage.removeItem('foodpath-visit-v1')");
      const hook = await command('Page.addScriptToEvaluateOnNewDocument',{source:`
        window.__counterAttempts = [];
        const nativeFetch = window.fetch.bind(window);
        window.fetch = (url,options={}) => {
          const path = new URL(url,location.href).pathname;
          if(path === '/data/events.json') return new Promise(()=>{});
          if(path === '/api/visits') {
            window.__counterAttempts.push(options.method || 'GET');
            if(${JSON.stringify(mode)} === 'all' || (${JSON.stringify(mode)} === 'post' && options.method === 'POST')) return Promise.reject(new TypeError('Simulated counter transport failure'));
          }
          return nativeFetch(url,options);
        };
        ${mode === 'storage' ? "Object.defineProperty(window,'sessionStorage',{get(){throw new Error('Storage unavailable');}});" : ''}
      `});
      try {
        await command('Page.navigate',{url:origin+'/'});
        await waitFor(`window.__counterAttempts?.length === ${mode === 'storage' ? 1 : 2}`);
        if(mode === 'all') {
          assert.equal(await evaluate("document.getElementById('site-visits').hidden"),true);
        } else {
          await waitFor("!document.getElementById('site-visits').hidden");
          assert.equal(await evaluate("document.getElementById('site-visits').textContent"),nextCount);
        }
        await delay(1800);
        assert.deepEqual(await evaluate('window.__counterAttempts'),mode === 'storage' ? ['GET'] : ['POST','GET']);
      } finally { await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:hook.identifier}); }
    }
    console.log(`Worker counter verified: ${count}; reload unchanged; next session ${nextCount}; Bengali, stalled dashboard, POST fallback, unavailable storage and hidden failure passed.`);
    await command('Page.navigate',{url:origin+'/'});
    await waitFor("document.querySelectorAll('#featured-pandals button').length > 0");
  }
  assert.equal(await evaluate("document.body.classList.contains('puja-route')"), true);
  assert.equal(await evaluate("document.querySelector('.safety-only').hidden"), true);
  assert.equal(await evaluate("document.getElementById('headline').textContent.includes('PUJA')"), true);
  assert.equal(await evaluate("document.querySelector('.evidence-banner').hidden"), true);
  assert.equal(await evaluate("document.getElementById('region-count').textContent.includes('223')"), true);
  await screenshot('puja-home', false);
  if (process.env.FOOD_UPDATE_PREVIEWS === '1') await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1360, deviceScaleFactor: 1, mobile: false });
  await publicScreenshot('docs/assets/puja_preview.png');
  if (process.env.FOOD_UPDATE_PREVIEWS === '1') await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  assert.ok(await evaluate("document.querySelectorAll('#featured-pandals article').length <= 6"));
  assert.equal(await evaluate("document.querySelector('#google-map-host iframe') === null"), true);
  assert.equal(mapScriptLoads, 0);
  const mapActionBeforePandal = await evaluate("({disabled:document.getElementById('load-google-map').disabled,hidden:document.getElementById('load-google-map').hidden})");
  if (process.env.FOOD_LIVE_MAP_SMOKE === '1') assert.deepEqual(mapActionBeforePandal, { disabled: false, hidden: false });
  else assert.equal(mapActionBeforePandal.hidden, true);
  await evaluate("document.querySelector('#featured-pandals button').click()");
  assert.deepEqual(await evaluate("({disabled:document.getElementById('load-google-map').disabled,hidden:document.getElementById('load-google-map').hidden})"), mapActionBeforePandal);
  if (process.env.FOOD_LIVE_MAP_SMOKE === '1') {
    await waitFor("document.getElementById('google-map-status').textContent !== 'The festival and area lists work without loading Google Maps.'");
    if (await evaluate("!document.getElementById('load-google-map').disabled")) {
      await evaluate("document.getElementById('load-google-map').click(); document.getElementById('load-google-map').click()");
      await waitFor("document.querySelector('#google-map-host iframe') && document.getElementById('map-fallback').hidden");
      await waitFor("document.querySelector('#google-map-host iframe').contentDocument.querySelector('.gm-style') !== null");
      await delay(1500);
      await evaluate("document.querySelector('#google-map-host iframe').scrollIntoView({block:'center'})");
      await screenshot('google-map-live', false);
      await evaluate("const d=document.querySelector('#google-map-host iframe').contentDocument; d.getElementById('areas-layer').click(); d.getElementById('pandals-layer').click(); d.getElementById('pandals-layer').click()");
      assert.equal(mapScriptLoads, 1);
      assert.equal(await evaluate("document.querySelectorAll('#google-map-host iframe').length"), 1);
    }
  }
  await evaluate("document.getElementById('pandal-search').focus(); document.getElementById('pandal-search').value='bag'; document.getElementById('pandal-search').dispatchEvent(new Event('input'))");
  assert.ok(await evaluate("document.querySelectorAll('#pandal-options [role=option]').length >= 1 && document.querySelectorAll('#pandal-options [role=option]').length <= 8"));
  assert.equal(await evaluate("document.getElementById('pandal-options').getBoundingClientRect().top >= document.getElementById('pandal-search').getBoundingClientRect().bottom"), true);
  await evaluate("document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  assert.equal(await evaluate("document.getElementById('selected-pandal').hidden"), false);
  if (process.env.FOOD_LIVE_MAP_SMOKE === '1') assert.equal(mapScriptLoads, 1);
  const foodMode = JSON.parse(readFileSync(resolve(root, 'site/data/food_provider.json'), 'utf8')).provider;
  if (foodMode !== 'google') {
    assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('© OpenStreetMap contributors')"), true);
  }
  assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length"), 0);
  assert.equal(await evaluate("document.querySelectorAll('[data-food-search]').length"), 1);
  assert.equal(await evaluate("document.querySelector('.area-summary').hidden"), true);
  assert.equal(await evaluate("document.getElementById('festival-food-geography').hidden"), false);
  assert.equal(await evaluate("document.querySelectorAll('[data-food-pandal]').length"), 14);
  assert.equal(await evaluate("[...document.querySelectorAll('.restaurant-links a')].every(a => new URL(a.href).hostname === 'www.google.com' && new URL(a.href).searchParams.has('query'))"), true);
  await delay(400);
  await evaluate("document.getElementById('puja').scrollIntoView({block:'start'})");
  await screenshot('puja-desktop', false);
  if (foodMode !== 'google') {
    await evaluate("document.getElementById('pandal-search').value='Ekdalia Evergreen'; document.getElementById('pandal-search').dispatchEvent(new Event('input')); document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    assert.equal(await evaluate("document.querySelector('.restaurant-links strong').textContent !== 'Restaurant on Google Maps'"), true);
    assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('Approximate straight-line distance')"), true);
    assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length"), 12);
    assert.equal(await evaluate("document.getElementById('nearby-food-count').textContent.startsWith('13 named')"), true);
    await evaluate("document.querySelector('[data-food-more]').click()");
    assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length"), 13);
    assert.equal(await evaluate("document.querySelector('[data-food-more]').hidden"), true);
    assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('Restaurant on Google Maps')"), false);
    assert.equal(await evaluate("[...document.querySelectorAll('.restaurant-links a')].every(a => new URL(a.href).searchParams.has('query'))"), true);
    await screenshot('osm-food-desktop', false);
    await evaluate("window.lastFoodFocus=null; document.addEventListener('foodpath-focus-pandal', e => window.lastFoodFocus=e.detail)");
    for (const [name, count] of [['Singhi Park', 18], ['Deshapriya Park', 13]]) {
      await evaluate(`[...document.querySelectorAll('[data-food-pandal]')].find(b => b.textContent.includes(${JSON.stringify(name)})).click()`);
      assert.equal(await evaluate(`document.getElementById('selected-pandal-title').textContent.includes(${JSON.stringify(name)})`), true);
      assert.equal(await evaluate(`document.getElementById('nearby-food-count').textContent.startsWith('${count} named')`), true);
      assert.equal(await evaluate("document.querySelector('[data-food-pandal][aria-pressed=true]').dataset.foodPandal === new URL(location.href).searchParams.get('pandal')"), true);
      assert.equal(await evaluate("window.lastFoodFocus === new URL(location.href).searchParams.get('pandal')"), true);
    }
    // The map host dispatches this same selection event; no separate food state.
    await evaluate("document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:'bagbazar-sarbojanin'}))");
    assert.equal(await evaluate("document.getElementById('selected-pandal-title').textContent.includes('Bagbazar')"), true);
    await evaluate("document.getElementById('pandal-search').value='Naktala'; document.getElementById('pandal-search').dispatchEvent(new Event('input')); document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length"), 0);
    assert.equal(await evaluate("document.querySelectorAll('[data-food-search]').length"), 1);
    await evaluate("[...document.querySelectorAll('[data-food-pandal]')].find(b => b.textContent.includes('Ekdalia')).click()");
  }
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  await evaluate("document.getElementById('festival-food-geography').scrollIntoView({block:'start'})");
  await screenshot('festival-food-mobile', false);
  assert.equal(await evaluate("[...document.querySelectorAll('[data-food-pandal]')].every(b => b.getBoundingClientRect().right <= innerWidth)"), true);
  await evaluate("window.scrollTo(0,0)");
  await screenshot('puja-home-mobile', false);
  await evaluate("document.getElementById('puja').scrollIntoView({block:'start'})");
  await screenshot('puja-mobile', false);
  if (foodMode !== 'google') {
    await evaluate("document.getElementById('selected-pandal').scrollIntoView({block:'start'})");
    await screenshot('osm-food-mobile', false);
  }
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.puja-hero-art img')).animationName"), 'none');
  await command('Emulation.setEmulatedMedia', { features: [] });
  await evaluate("document.getElementById('pandal-search').value='no-such-pandal'; document.getElementById('pandal-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.getElementById('pandal-search-status').textContent.includes('No matching pandals')"), true);
  await evaluate("document.querySelector('#featured-pandals button').click()");
  assert.equal(await evaluate("document.getElementById('selected-pandal-title').textContent.includes('Ekdalia')"), true);
  await evaluate("document.getElementById('pandal-search').value='Shibpur Sastitala'; document.getElementById('pandal-search').dispatchEvent(new Event('input')); document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('Current map location is not independently reviewed.')"), true);
  assert.equal(await evaluate("document.querySelectorAll('[data-food-search], .restaurant-links li').length"), 0);
  // Region switches share selection, food, geography and lazy-map state.
  await evaluate("document.querySelector('[data-region=california]').click()");
  await waitFor("document.getElementById('puja-discovery').getAttribute('aria-busy') === 'false'");
  assert.equal(await evaluate("document.getElementById('selected-pandal').hidden && !new URL(location.href).searchParams.has('pandal')"), true);
  assert.equal(await evaluate(`document.getElementById('region-count').textContent.includes('${californiaCount} source-backed')`), true);
  assert.equal(await evaluate("document.getElementById('map-coverage').textContent.startsWith('4 independently')"), true);
  assert.equal(await evaluate("[...document.querySelectorAll('[data-safety-context]')].every(n => n.hidden)"), true);
  assert.equal(await evaluate("[...document.querySelectorAll('[data-food-pandal]')].every(b => b.dataset.foodPandal.startsWith('ca-'))"), true);
  assert.equal(await evaluate("document.getElementById('food-view-tabs').hidden"), false);
  await evaluate("document.getElementById('food-view-bengali').click()");
  assert.equal(await evaluate("document.getElementById('puja-discovery').hidden && !document.getElementById('regional-food-discovery').hidden"), true);
  assert.equal(await evaluate("new URL(location.href).searchParams.get('view')"), 'bengali-food');
  assert.equal(await evaluate("document.querySelectorAll('[data-regional-food-search]').length"), 4);
  assert.equal(await evaluate("[...document.querySelectorAll('[data-regional-food-search]')].every(a => { const u=new URL(a.href); return u.hostname==='www.google.com' && u.searchParams.get('query').includes('Bengali') && !u.searchParams.has('key') && !u.searchParams.has('query_place_id'); })"), true);
  assert.equal(await evaluate(`document.getElementById('region-count').textContent.includes('${californiaCount} source-backed')`), true);
  await screenshot('california-bengali-food-mobile', false);
  await evaluate("document.getElementById('food-view-bengali').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
  assert.equal(await evaluate("document.getElementById('puja-discovery').hidden"), false);
  await evaluate("document.getElementById('pandal-search').value='Ekdalia'; document.getElementById('pandal-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelectorAll('#pandal-options li').length"), 0);
  for (const id of ['ca-pashchimi', 'ca-sanskriti', 'ca-basc', 'ca-vbc']) {
    await evaluate(`document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:${JSON.stringify(id)}}))`);
    assert.equal(await evaluate("new URL(location.href).searchParams.get('region')"), 'california');
    assert.equal(await evaluate("document.querySelector('.puja-profile').textContent.includes('Last-known sourced location')"), true);
    assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length <= 20"), true);
    assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('Restaurant on Google Maps')"), false);
  }
  for (const name of ['Taco Bell', 'RING Baked Tofu Donuts, Sea Salt Coffee, Matcha Tea']) {
    assert.equal(await evaluate(`(() => {
      const row = [...document.querySelectorAll('.restaurant-links li')].find(n => n.textContent.includes(${JSON.stringify(name)}));
      const link = row?.querySelector('a'); if (!link) return false;
      const url = new URL(link.href);
      const query = url.searchParams.get('query');
      if (!query.startsWith(${JSON.stringify(name)} + ', ') || !query.includes('California, US, ')) return false;
      return /-?\\d+\\.\\d+,-?\\d+\\.\\d+$/.test(url.searchParams.get('query'))
        && !url.searchParams.has('query_place_id') && !url.searchParams.has('key') && link.target === '_blank';
    })()`), true);
  }
  await delay(500); // Let the existing reduced-motion-aware panel reveal finish.
  await screenshot('california-food-mobile', false);
  for (const width of [390, 768, 1440]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.equal(await evaluate("innerWidth <= 650 ? document.getElementById('region-select').getBoundingClientRect().height >= 44 : [...document.querySelectorAll('.region-tab')].every(b => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().right <= innerWidth)"), true);
  }
  await screenshot('california-food-desktop', false);
  await evaluate("document.getElementById('puja').scrollIntoView({block:'start'})");
  await delay(500);
  await screenshot('california-search-desktop', false);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1360, deviceScaleFactor: 1, mobile: false });
  await publicScreenshot('docs/assets/california_food_preview.png');
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:'ca-agomoni'}))");
  assert.equal(await evaluate("document.querySelectorAll('[data-food-search], .restaurant-links li').length"), 0);
  await evaluate("document.querySelector('[data-region=california]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
  await waitFor("document.getElementById('region-count').textContent.includes('223') && document.getElementById('puja-discovery').getAttribute('aria-busy') === 'false'");
  assert.equal(await evaluate("document.getElementById('selected-pandal').hidden"), true);
  assert.equal(await evaluate("document.querySelector('[data-region=kolkata]').getAttribute('aria-selected')"), 'true');
  assert.equal(await evaluate("document.getElementById('food-view-tabs').hidden && document.getElementById('regional-food-discovery').hidden"), true);
  // Five-region selection reuses the same public state, including sparse catchments.
  for (const [region, ids] of [['london', ['london-camden','london-bcsc']], ['toronto', ['gta-durba','gta-apcat']], ['melbourne', ['melbourne-melba','melbourne-bsm']]]) {
    for (const id of ids) {
      await evaluate(`document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:${JSON.stringify(id)}}))`);
      await waitFor(`new URL(location.href).searchParams.get('pandal') === '${id}' && !document.getElementById('selected-pandal').hidden`);
      assert.equal(await evaluate("new URL(location.href).searchParams.get('region')"), region);
      assert.equal(await evaluate(`document.getElementById('region-count').textContent.includes('${regionCount(region)} source-backed')`), true);
      assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('Restaurant on Google Maps')"), false);
      const featuredCount = await evaluate("document.querySelectorAll('#featured-pandals button').length");
      if (regionCount(region) <= 6) assert.equal(featuredCount, regionCount(region));
      else assert.ok(featuredCount <= 6);
      assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length <= 20"), true);
      assert.equal(await evaluate("document.querySelector('.profile-report').textContent.includes('Report changed')"), true);
      assert.equal(await evaluate("document.querySelector('.nearby-food-section').previousElementSibling.classList.contains('puja-profile')"), true);
      assert.equal(await evaluate("document.querySelector('.puja-profile').querySelector('.restaurant-links') === null"), true);
      assert.equal(await evaluate("[...document.querySelectorAll('.puja-actions a')].some(a=>a.textContent === 'Official site')"), true);
      for (const width of [390,768,1440]) {
        await command('Emulation.setDeviceMetricsOverride', {width,height:1000,deviceScaleFactor:1,mobile:width<600});
        assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
      }
    }
    await screenshot(`global-${region}`, false);
  }
  assert.equal(await evaluate("[...document.querySelectorAll('.puja-actions a')].some(a=>a.textContent.includes('Directions'))"), false); // Approximate racecourse anchor.
  await command('Browser.grantPermissions', {origin:'http://127.0.0.1:8000',permissions:['geolocation']});
  await command('Emulation.setGeolocationOverride', {latitude:51.5423492,longitude:-0.1732779,accuracy:50});
  await evaluate("document.getElementById('puja-near-me').click()");
  await waitFor("document.querySelectorAll('#near-me-results button').length > 0");
  assert.equal(await evaluate("document.querySelector('#near-me-results button').textContent.includes('Camden')"),true);
  await evaluate("document.querySelector('#near-me-results button').click()");
  await waitFor("new URL(location.href).searchParams.get('pandal') === 'london-camden'");
  assert.equal(await evaluate("new URL(location.href).searchParams.get('region')"),'london');
  assert.equal(await evaluate("location.href.includes('51.542') || JSON.stringify({...localStorage,...sessionStorage}).includes('51.542')"),false);
  await command('Emulation.setGeolocationOverride', {latitude:0,longitude:0,accuracy:50});
  await evaluate("document.getElementById('puja-near-me').click()");
  await waitFor("document.getElementById('near-me-status').textContent.includes('No mapped FoodPath')");
  await command('Emulation.setGeolocationOverride', {});
  await evaluate("document.getElementById('puja-near-me').click()");
  await waitFor("document.getElementById('near-me-status').textContent.includes('Could not obtain')");
  await command('Browser.setPermission', {origin:'http://127.0.0.1:8000',permission:{name:'geolocation'},setting:'denied'});
  await evaluate("document.getElementById('puja-near-me').click()");
  await waitFor("document.getElementById('near-me-status').textContent.includes('permission was not granted')");
  await evaluate("document.querySelector('[data-map-scope=world]').click()");
  assert.equal(await evaluate(`document.getElementById('map-coverage').textContent.startsWith('${markerIDs().length} ')`) , true);
  assert.equal(await evaluate("document.querySelectorAll('#google-map-host iframe').length"),0);
  assert.equal(await evaluate("[...document.querySelectorAll('[data-safety-context]')].every(n=>n.hidden)"),true);
  await evaluate("document.querySelector('[data-map-scope=region]').click()");
  assert.equal(await evaluate(`document.getElementById('map-coverage').textContent.startsWith('${markerIDs('london').length} ')`) , true);
  await evaluate("document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:'bagbazar-sarbojanin'}))");
  await waitFor("new URL(location.href).searchParams.get('region') === 'kolkata'");
  if (foodMode !== 'google') {
    foodFixture = true;
    await command('Fetch.enable', { patterns: [{ urlPattern: '*data/osm_food.json*' }] });
    await command('Page.navigate', { url: 'http://127.0.0.1:8000/?pandal=bagbazar-sarbojanin' });
    await waitFor("document.querySelectorAll('.restaurant-links li').length === 12");
    assert.equal(await evaluate("document.getElementById('nearby-food-count').textContent.startsWith('20 named')"), true);
    await evaluate("document.querySelector('[data-food-more]').click(); document.querySelector('[data-food-more]').click()");
    assert.equal(await evaluate("document.querySelectorAll('.restaurant-links li').length"), 20);
    assert.equal(await evaluate("document.querySelector('[data-food-more]').hidden"), true);
    assert.equal(await evaluate("document.getElementById('selected-pandal').textContent.includes('nearest 20')"), true);
    foodFixture = false;
    await command('Fetch.disable');
  }
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?lang=bn#puja' });
  await waitFor("document.querySelectorAll('#featured-pandals button').length > 0");
  await evaluate("document.getElementById('pandal-search').value='বাগবাজার'; document.getElementById('pandal-search').dispatchEvent(new Event('input')); document.getElementById('pandal-search').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  assert.equal(await evaluate("document.getElementById('pandal-options').hidden"), true);
  await evaluate("document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:'bagbazar-sarbojanin'}))");
  assert.equal(await evaluate("document.getElementById('selected-pandal-title').textContent.includes('বাগবাজার')"), true);
  await screenshot('puja-bengali', false);
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?region=california&lang=bn&pandal=ca-sanskriti' });
  await waitFor("document.getElementById('selected-pandal-title')?.textContent === 'Sanskriti Durga Puja'");
  assert.equal(await evaluate("document.documentElement.lang"), 'bn');
  assert.equal(await evaluate("document.querySelector('link[rel=canonical]').href"), 'https://foodpath.nemoneek.com/');
  assert.equal(await evaluate(`document.getElementById('region-count').textContent.includes('${californiaCount}')`), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('california-bengali', false);
  await evaluate("document.getElementById('food-view-bengali').click()");
  assert.equal(await evaluate("document.querySelectorAll('[data-regional-food-search]').length"), 4);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('california-regional-food-bengali', false);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?module=safety' });
  await waitFor("document.getElementById('lifecycle-summary') !== null");
  assert.equal(await evaluate("document.getElementById('dashboard-view').hidden"), false);
  assert.equal(await evaluate("document.body.classList.contains('safety-route')"), true);
  assert.equal(await evaluate("document.querySelector('.evidence-banner').hidden"), false);
  assert.equal(await evaluate("document.getElementById('puja').hidden"), true);
  assert.equal(await evaluate("document.querySelector('.area-summary').hidden"), false);
  assert.equal(await evaluate("document.getElementById('festival-food-geography').hidden"), true);
  assert.equal(await evaluate("document.getElementById('phase1-help').textContent.includes('Public Food Safety correction submissions are temporarily closed')"), true);
  // README preview is captured from the Puja homepage above.
  await evaluate("document.querySelector('.map-panel').scrollIntoView({block:'start'})");
  await screenshot('map-desktop');
  await evaluate("window.scrollTo(0,0)");
  await screenshot('food-safety-module', false);
  assert.equal(await evaluate("document.querySelectorAll('.basemap-outline').length"), 0);
  assert.equal(await evaluate("document.querySelectorAll('#chart-map button').length > 0"), true);
  await waitFor("document.getElementById('google-map-status').textContent !== 'The festival and area lists work without loading Google Maps.'");
  assert.equal(await evaluate("/temporarily unavailable|only on request/.test(document.getElementById('google-map-status').textContent)"), true);
  assert.equal(await evaluate("document.getElementById('evidence-register').open"), false);
  await evaluate("document.querySelector('a[href$=\"#evidence\"]').click()");
  assert.equal(await evaluate("document.getElementById('evidence-register').open"), true);
  const originalQuote = original.records[0].sources[0].evidence_quote;
  await command('Page.navigate', { url: `http://127.0.0.1:8000/?lang=bn&event=${original.records[0].event_id}` });
  await waitFor("document.querySelector('#record-detail blockquote') !== null");
  assert.equal(await evaluate("document.documentElement.lang"), 'bn');
  assert.equal(await evaluate("document.getElementById('patterns-heading').textContent"), 'প্রতিবেদনের তথ্যচিত্র');
  assert.equal(await evaluate("document.querySelector('#record-detail blockquote').textContent"), originalQuote);
  assert.equal(await evaluate("document.getElementById('dashboard-view').hidden"), true);
  assert.equal(await evaluate("document.getElementById('dashboard-view').getBoundingClientRect().height"), 0);
  assert.equal(await evaluate("document.getElementById('phase1-help') === null"), true);
  assert.equal(await evaluate("document.getElementById('back-to-tracker').href.includes('lang=bn')"), true);
  await screenshot('bengali-detail');
  await evaluate("document.getElementById('back-to-tracker').click()");
  await waitFor("document.getElementById('phase1-help')?.textContent.includes('নথির উৎস কীভাবে যাচাই করা হয়')");
  assert.equal(await evaluate("document.getElementById('dashboard-view').hidden"), false);
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/assets/social-preview.svg' });
  await waitFor("document.documentElement.tagName === 'svg'");
  await publicScreenshot('site/assets/social-preview.png');
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?module=safety' });
  await waitFor(`document.getElementById('metric-events')?.textContent === '${original.record_count}'`);
  assert.equal(await evaluate("document.getElementById('empty-evidence').hidden"), original.record_count > 0);
  assert.equal(await evaluate("document.querySelector('.evidence-banner').textContent.includes('Inclusion is not a finding of wrongdoing')"), true);
  assert.equal(await evaluate("document.querySelectorAll('link[rel=canonical]').length"), 1);
  assert.equal(await evaluate("document.querySelector('link[rel=canonical]').href"), 'https://foodpath.nemoneek.com/');
  assert.equal(await evaluate("document.querySelectorAll('link[rel=alternate][hreflang]').length"), 0);
  await screenshot('zero-desktop');
  await publicScreenshot('docs/assets/dashboard_preview.png');
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  await screenshot('zero-mobile');
  for (const page of ['disclaimer', 'methodology', 'corrections', 'data', 'contribute']) {
    // Use the preview's browser origin/certificate, including local Worker HTTPS.
    const response = await evaluate(`fetch('/${page}.html').then(async r=>({status:r.status,text:await r.text()}))`);
    assert.equal(response.status, 200);
    assert.ok(response.text.includes('Inclusion is not a finding of wrongdoing'));
  }
  for (const page of ['methodology', 'corrections', 'contribute', 'policies/privacy']) {
    for (const lang of ['', '?lang=bn']) {
      await command('Page.navigate', { url: `http://127.0.0.1:8000/${page}.html${lang}` });
      await waitFor("document.querySelector('.language-switch') !== null || document.querySelector('[hreflang]') !== null");
      assert.equal(await evaluate("document.querySelector('.status-strip').textContent.includes('wrongdoing')"), false);
      assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
      assert.equal(await evaluate("document.querySelectorAll('link[rel=canonical]').length"), 1);
      if (lang) {
        assert.equal(await evaluate("document.documentElement.lang"), 'bn');
        assert.equal(await evaluate("document.querySelector('main > aside.notice') === null"), true);
      }
      if (page === 'methodology' || page === 'policies/privacy') await screenshot(`launch-${page.replace('/', '-')}-${lang ? 'bn' : 'en'}`);
      if (page === 'corrections') {
        await waitFor("document.querySelector('#puja-correction-action a') !== null");
        assert.equal(await evaluate("document.querySelector('#puja-correction-action a').href"),'https://forms.gle/DfebWArXd7AFtH9d7');
        assert.equal(await evaluate("document.querySelector('#puja-correction-action a').target"),'_blank');
        assert.equal(await evaluate("document.querySelectorAll('#puja-corrections a[href*=github]').length"),0);
        assert.equal(await evaluate("document.querySelectorAll('#correction-link,#source-link,#github,a[href*=\"issues/new\"]').length"),0);
        assert.equal(await evaluate("document.querySelector('[data-evidence-context]').textContent.includes('temporarily closed') || document.querySelector('[data-evidence-context]').textContent.includes('সাময়িকভাবে বন্ধ')"),true);
        await screenshot(`corrections-mobile-${lang?'bn':'en'}`,false);
        await evaluate("document.getElementById('evidence-corrections-heading').scrollIntoView()");
        await screenshot(`corrections-evidence-${lang?'bn':'en'}`,false);
      }
    }
  }
  intercept = true;
  await command('Fetch.enable', { patterns: [{ urlPattern: '*data/events.json*' }] });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => { const b = document.createElement('div'); b.textContent = 'SYNTHETIC BROWSER TEST — NOT PRODUCTION DATA'; b.className = 'notice'; document.body.prepend(b); });` });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/' });
  await waitFor("document.getElementById('metric-events')?.textContent === '2'");
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows tr').length"), 2);
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows .source-warning').length"), 1);
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows img').length"), 0);
  await evaluate("document.querySelector('#chart-areas g[role=button]').dispatchEvent(new MouseEvent('click'))");
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows tr').length"), 1);
  assert.equal(await evaluate("document.querySelector('#evidence-rows td:last-child a').rel"), 'noopener noreferrer');
  assert.equal(await evaluate("document.getElementById('filter-explanation').textContent.includes('Area')"), true);
  await evaluate("document.getElementById('clear-filter').click()");
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows tr').length"), 2);
  await evaluate("document.getElementById('search').value='Another Area'; document.getElementById('search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate("document.querySelectorAll('#evidence-rows tr').length"), 1);
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await screenshot('synthetic-filter');
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?event=WBFS-aaaaaaaaaaaa' });
  await waitFor("document.querySelector('#record-detail blockquote') !== null");
  assert.equal(await evaluate("document.getElementById('dashboard-view').hidden"), true);
  assert.equal(await evaluate("document.getElementById('dashboard-view').getBoundingClientRect().height"), 0);
  assert.equal(await evaluate("document.querySelectorAll('#record-detail img').length"), 0);
  assert.equal(await evaluate("document.getElementById('record-detail').textContent.includes('SOURCE VERIFIED means')"), true);
  assert.equal(await evaluate("document.getElementById('record-detail').textContent.includes('Inclusion is not a finding of wrongdoing')"), true);
  await evaluate("document.getElementById('back-to-tracker').click()");
  await waitFor("document.getElementById('dashboard-view')?.hidden === false && document.querySelector('.record-link') !== null");
  assert.equal(await evaluate("document.body.classList.contains('safety-route')"), true);
  assert.equal(await evaluate("document.getElementById('record-detail').hidden"), true);
  if (process.env.FOOD_MOCK_GLOBAL_MAP === '1') {
    intercept = false; mapFixture = true;
    await command('Fetch.enable',{patterns:[{urlPattern:'*maps-config.json*'},{urlPattern:'*maps.googleapis.com/maps/api/js*'}]});
    await command('Page.navigate',{url:'http://127.0.0.1:8000/?region=london'});
    await waitFor("!document.getElementById('load-google-map').hidden && !document.getElementById('load-google-map').disabled && document.getElementById('region-count').textContent.includes('London')");
    await evaluate("document.querySelector('[data-map-scope=world]').click()");
    assert.equal(await evaluate("document.querySelectorAll('#google-map-host iframe').length"),0);
    await evaluate("document.getElementById('load-google-map').click();document.getElementById('load-google-map').click()");
    await waitFor(`(()=>{try{return document.querySelector('#google-map-host iframe')?.contentWindow.__foodpathTestMap?.data.features.length === ${markerIDs().length}}catch{return false}})()`);
    assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentWindow.__foodpathMapInstances"),1);
    assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.data.features.every(f=>f.properties.kind==='pandal')"),true);
    assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.bounds.length"),markerIDs().length);
    for (const [id,region] of [['ca-pashchimi','california'],['gta-apcat','toronto'],['melbourne-melba','melbourne'],['london-bcsc','london'],['ekdalia-evergreen-club-durga-puja','kolkata']]) {
      const mapped = markerIDs().includes(`pandal-${id}`);
      if (mapped) {
        await evaluate(`(()=>{const w=document.querySelector('#google-map-host iframe').contentWindow;const f=w.__foodpathTestMap.data.features.find(f=>f.id==='pandal-${id}');w.__foodpathTestMap.data.listeners.click({feature:f,latLng:{}});w.__foodpathInfo.content.querySelector('button').click();})()`);
      } else {
        assert.equal(await evaluate(`document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.data.features.some(f=>f.id==='pandal-${id}')`),false);
        await evaluate(`document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:'${id}'}))`);
      }
      await waitFor(`new URL(location.href).searchParams.get('pandal') === '${id}' && new URL(location.href).searchParams.get('region') === '${region}'`);
      if (mapped) assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.zoom"),14);
    }
    await evaluate("document.querySelector('[data-map-scope=region]').click()");
    await waitFor(`document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.data.features.filter(f=>f.properties.kind==='pandal').length === ${markerIDs('kolkata').length}`);
    assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentWindow.__foodpathMapInstances"),1);
    assert.equal(await evaluate("document.querySelector('#google-map-host iframe').contentDocument.querySelectorAll('script[src*=maps]').length"),1);
    for (const region of ['london', 'toronto', 'melbourne', 'california', 'kolkata']) {
      await evaluate(`document.querySelector('[data-region=${region}]').click()`);
      await waitFor(`document.querySelector('[data-region=${region}]').getAttribute('aria-selected') === 'true' && document.getElementById('puja-discovery').getAttribute('aria-busy') === 'false'`);
      const rows = pujaRecords.filter(p => p.region_id === region && p.enabled !== false);
      const markerIDs = pandalMarkers(rows).map(m => m.id).sort();
      await waitFor(`JSON.stringify(document.querySelector('#google-map-host iframe').contentWindow.__foodpathTestMap.data.features.filter(f=>f.properties.kind==='pandal').map(f=>f.id).sort()) === ${JSON.stringify(JSON.stringify(markerIDs))}`);
      const names = await evaluate("[...document.querySelectorAll('#featured-pandals h4')].map(n=>n.textContent)");
      if (rows.length <= 6) assert.deepEqual(names, rows.map(p => p.name));
      else assert.ok(names.length <= 6);
      for (const width of [1440, 390]) {
        await command('Emulation.setDeviceMetricsOverride', {width,height:1000,deviceScaleFactor:1,mobile:width<600});
        await evaluate("document.getElementById('featured-heading').scrollIntoView({block:'start'})");
        await delay(300);
        assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true);
        await screenshot(`featured-${region}-${width}`, false);
      }
      if (rows.length <= 6) {
        for (const [index, row] of rows.entries()) {
          await evaluate(`document.querySelectorAll('#featured-pandals button')[${index}].click()`);
          await waitFor(`new URL(location.href).searchParams.get('pandal') === ${JSON.stringify(row.pandal_id)} && !document.getElementById('selected-pandal').hidden`);
          assert.equal(await evaluate("new URL(location.href).searchParams.get('region')"), region);
          assert.ok(await evaluate("document.querySelector('.puja-profile') !== null"));
        }
      }
      console.log(`Regional presentation: ${region}, ${rows.length} published, ${names.length} featured, ${markerIDs.length} eligible markers; desktop/mobile passed.`);
    }
    console.log('Configured browser map transport: synthetic Google fixture; eligible markers and historical catalog selections passed, one map instance/script.');
  }
  // Rich/historical profile fixtures are browser-memory only, never catalog facts.
  await command('Page.navigate', {url:origin+'/?region=london&pandal=london-bcsc'});
  await waitFor("document.querySelector('.puja-profile') && !document.getElementById('selected-pandal').hidden");
  const profileActions = await evaluate(`(async()=>{
    const data=await (await fetch('data/pandals.json')).json();
    const p=data.records.find(p=>p.pandal_id==='london-bcsc');
    const anchors=[...document.querySelectorAll('.puja-actions a')];
    const direction=anchors.find(a=>a.textContent==='Directions');
    return {href:direction?.href ?? null,
      target:direction?.target,rel:direction?.rel,
      official:anchors.some(a=>a.textContent==='Official site'),
      share:[...document.querySelectorAll('.puja-actions button')].some(b=>b.textContent==='Share Puja')};
  })()`);
  assert.equal(profileActions.href,directionsURL(pujaRecords.find(p=>p.pandal_id==='london-bcsc')));
  if (profileActions.href) {
    assert.equal(profileActions.target,'_blank');
    assert.equal(profileActions.rel,'noopener noreferrer');
  }
  assert.ok(profileActions.official && profileActions.share);
  for (const [width,bn,historical] of [[1440,false,false],[768,false,true],[390,true,false]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600});
    await evaluate(`(async()=>{const {renderProfile}=await import('./puja-profile.mjs');const data=await (await fetch('data/pandals.json')).json();const p=structuredClone(data.records.find(p=>p.pandal_id==='london-bcsc'));p.name='Fixture profile — not published';p.edition.year=new Date().getUTCFullYear()-${historical ? 1 : 0};p.edition.start_date=p.edition.year+'-10-17';p.edition.end_date=p.edition.year+'-10-18';p.edition.programme_notes=[{title:'Fixture programme',text:'Synthetic cultural highlight',evidence:p.sources}];p.about={text:'Synthetic source-grounded introduction fixture',evidence:p.sources};document.querySelector('.puja-profile').replaceWith(renderProfile(p,{label:'London'},[],${bn}));})()`);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true);
    assert.equal(await evaluate("document.querySelector('.puja-profile').textContent.includes('Fixture programme')"),!historical);
    if(historical) assert.equal(await evaluate("[...document.querySelectorAll('.puja-actions a')].some(a=>a.textContent==='Directions')"),false);
    await evaluate("document.querySelector('.profile-more').open=true;document.querySelector('.puja-profile').scrollIntoView({block:'start'})");
    await delay(500);
    await screenshot(`profile-${width}-${bn?'bn':'en'}-${historical?'historical':'current'}`,false);
  }
  // Address-only reviewed edition: no fabricated marker or inherited old coordinates.
  const addressTarget = await evaluate(`(async()=>{
    const {renderProfile}=await import('./puja-profile.mjs');
    const data=await (await fetch('data/pandals.json')).json();
    const p=structuredClone(data.records.find(p=>p.pandal_id==='london-bcsc'));
    p.edition.year=new Date().getUTCFullYear();
    p.edition.location.latitude=null;p.edition.location.longitude=null;
    document.querySelector('.puja-profile').replaceWith(renderProfile(p,{label:'London'},[],false));
    const a=[...document.querySelectorAll('.puja-actions a')].find(a=>a.textContent==='Directions');
    return {actual:new URL(a.href).searchParams.get('destination'),
      expected:[p.edition.location.venue,p.edition.location.address,p.edition.location.city].filter(Boolean).join(', ')};
  })()`);
  assert.equal(addressTarget.actual,addressTarget.expected);
  // Fixed synthetic edition, controlled UTC boundary; never alter published data.
  for (const [at, current] of [['2026-12-31T23:59:59Z',true],['2027-01-01T00:00:00Z',false],['2030-01-01T00:00:00Z',false]]) {
    const result = await evaluate(`(async()=>{
      const {renderProfile}=await import('./puja-profile.mjs');
      const {pandalMarkers}=await import('./map-host.mjs');
      const {nearestPujas}=await import('./global-puja.mjs');
      const {parsePlaces,searchPandals}=await import('./puja.mjs');
      const loc={latitude:51.5,longitude:0,venue:'Fixture Hall',coordinate_precision:'venue',coordinate_source:'https://example.org/fixture'};
      const p={pandal_id:'rollover-fixture',name:'Rollover Fixture',area:'Fixture area',region_id:'london',...loc,
        sources:[{source_url:'https://example.org/fixture',source_title:'Fixture',quote:'Fixture 2026'}],
        edition:{year:2026,confirmed:true,venue_reviewed:true,location:loc,start_date:'2026-10-17',end_date:'2026-10-18',timezone:'Europe/London'}};
      const before=JSON.stringify(p), NativeDate=Date;
      try {
        globalThis.Date=class extends NativeDate {
          constructor(...args){super(...(args.length?args:[${JSON.stringify(at)}]));}
          static now(){return NativeDate.parse(${JSON.stringify(at)});}
        };
        const parsed=parsePlaces({schema_version:'places-1',association_semantics:'historical_discovery_not_current_proximity',pandals:[],restaurants:[],associations:[]},{records:[p]});
        document.querySelector('.puja-profile').replaceWith(renderProfile(p,{label:'London'},[],false));
        return {search:searchPandals(parsed.index,'Rollover Fixture').length,
          markers:pandalMarkers([p]).length,near:nearestPujas([p],loc).length,
          directions:[...document.querySelectorAll('.puja-actions a')].some(a=>a.textContent==='Directions'),
          retained:JSON.stringify(p)===before};
      } finally {globalThis.Date=NativeDate;}
    })()`);
    assert.deepEqual(result,{search:1,markers:current?1:0,near:current?1:0,directions:current,retained:true});
  }
  console.log('Controlled UTC rollover: current, expired and later-year profiles retain searchable identities; stale map/Near Me/Directions excluded.');
  // Optional Puja delights: real audio decoding, no preload, fixture-only counter count.
  assert.equal(dhaakRequests, 0, 'No audio request before an explicit play gesture');
  assert.equal(dhaakVideoRequests, 0, 'No video request before an explicit play gesture');
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: 'http://127.0.0.1:8000/?region=california' });
  await waitFor("!document.getElementById('puja-calendar').hidden");
  assert.equal(await evaluate("document.getElementById('dhaak-audio').getAttribute('src')"), null);
  assert.equal(await evaluate("document.getElementById('dhaak-audio').autoplay"), false);
  await screenshot('delight-dhaak-idle', false);
  const idleFootprint = await evaluate("JSON.stringify(document.querySelector('#dhaak-toggle').getBoundingClientRect().toJSON())");
  assert.equal(await evaluate("document.getElementById('dhaak-toggle').contains(document.getElementById('dhaak-video'))"),true);
  assert.equal(await evaluate("document.getElementById('dhaak-toggle').innerText.trim()"),'');
  assert.equal(await evaluate("document.getElementById('dhaak-toggle').getAttribute('aria-label')"),'Play dhaak');
  const playDhaak = async () => {
    await evaluate("document.getElementById('dhaak-toggle').focus()");
    await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
    await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await waitFor("!document.getElementById('dhaak-audio').paused && document.getElementById('dhaak-audio').currentTime > 0");
  };
  await playDhaak();
  assert.equal(await evaluate("document.getElementById('dhaak-toggle').matches(':focus-visible')"),true);
  assert.equal(await evaluate("getComputedStyle(document.getElementById('dhaak-toggle')).outlineStyle"),'solid');
  await waitFor("document.getElementById('dhaak-video').style.visibility === 'visible' && document.getElementById('dhaak-video').currentTime > 0");
  assert.equal(await evaluate("JSON.stringify(document.querySelector('#dhaak-toggle').getBoundingClientRect().toJSON())"),idleFootprint,'Playback must not shift the integrated button');
  const videoMetadata=await evaluate("(()=>{const v=document.getElementById('dhaak-video');return {duration:v.duration,width:v.videoWidth,height:v.videoHeight,muted:v.muted,volume:v.volume,loop:v.loop,controls:v.controls,autoplay:v.autoplay}})()");
  assert.ok(videoMetadata.duration>0 && videoMetadata.width>0 && videoMetadata.height>0);
  assert.deepEqual([videoMetadata.muted,videoMetadata.volume,videoMetadata.loop,videoMetadata.controls,videoMetadata.autoplay],[true,0,true,false,false]);
  console.log('Dhaak video metadata:',JSON.stringify(videoMetadata));
  assert.equal(await evaluate("document.getElementById('dhaak-audio').loop"),true);
  assert.equal(await evaluate("document.getElementById('dhaak-audio').volume"),0.22);
  assert.equal(await evaluate("document.getElementById('dhaak-toggle').getAttribute('aria-pressed')"),'true');
  const duration = await evaluate("document.getElementById('dhaak-audio').duration");
  assert.ok(duration > 59 && duration < 62, 'Supplied MP3 decodes as a one-minute recording');
  await screenshot('delight-dhaak-playing', false);
  await evaluate("document.getElementById('dhaak-toggle').click()");
  assert.equal(await evaluate("document.getElementById('dhaak-audio').currentTime"),0);
  assert.equal(await evaluate("document.getElementById('dhaak-video').paused && document.getElementById('dhaak-video').currentTime === 0 && document.getElementById('dhaak-video').style.visibility === 'hidden'"),true);
  await screenshot('delight-dhaak-stopped',false);
  await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await playDhaak();
  assert.equal(await evaluate("document.getElementById('dhaak-video').paused && document.getElementById('dhaak-video').style.visibility === 'hidden'"),true);
  await screenshot('delight-dhaak-reduced-motion',false);
  await evaluate("document.getElementById('dhaak-toggle').click()");
  await command('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await playDhaak();
  await evaluate("import('./routes.mjs').then(({applyRoute})=>applyRoute(document,'?module=safety'))");
  await waitFor("document.getElementById('dhaak-audio').paused && !document.getElementById('dhaak-audio').loop");
  assert.equal(await evaluate("document.getElementById('dhaak-audio').currentTime"),0);
  assert.equal(await evaluate("document.getElementById('dhaak-video').paused && document.getElementById('dhaak-video').currentTime === 0 && document.getElementById('dhaak-video').style.visibility === 'hidden'"),true);
  await command('Page.navigate', {url:'http://127.0.0.1:8000/?module=safety'});
  await waitFor("document.body.classList.contains('safety-route')");
  assert.equal(await evaluate("document.getElementById('dhaak-audio').getAttribute('src')"),null);
  await screenshot('delight-safety-after-audio',false);
  for(const [width,bn] of [[1440,false],[780,false],[390,false],[390,true]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<500});
    await command('Page.navigate',{url:`http://127.0.0.1:8000/?region=california${bn?'&lang=bn':''}`});
    await waitFor("!document.getElementById('puja-calendar').hidden");
    // Fixed date ensures screenshots/tests do not become empty merely as the season passes.
    await evaluate(`(async()=>{const {renderCalendar}=await import('./puja-calendar.mjs');const {records}=await(await fetch('data/pandals.json')).json();renderCalendar(document.getElementById('puja-calendar'),records,'california',id=>document.dispatchEvent(new CustomEvent('foodpath-select-pandal',{detail:id})),{bn:${bn},today:'2026-10-09'});})()`);
    assert.equal(await evaluate("document.querySelectorAll('.calendar-select').length"),7);
    await evaluate("document.getElementById('puja-calendar').scrollIntoView({block:'center'})");
    await screenshot(`delight-calendar-${width}-${bn?'bn':'en'}`,false);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
    await evaluate("document.querySelector('.calendar-select').click()");
    await waitFor("new URL(location.href).searchParams.get('pandal') === 'ca-sanskriti'");
    assert.equal(await evaluate("document.querySelector('.profile-report').href"),'https://forms.gle/DfebWArXd7AFtH9d7');
    assert.equal(await evaluate("document.querySelector('.profile-report').rel"),'noopener noreferrer');
    assert.equal(await evaluate("[...document.querySelectorAll('.puja-actions a')].some(a=>a.textContent==='Directions'||a.textContent==='যাতায়াতের পথ')"),false);
    await evaluate(`(async()=>{const {renderCalendar}=await import('./puja-calendar.mjs');renderCalendar(document.getElementById('puja-calendar'),[],'california',()=>{},{bn:${bn}});document.getElementById('puja-calendar').scrollIntoView({block:'center'});})()`);
    assert.equal(await evaluate("document.querySelectorAll('.calendar-empty').length"),1);
    await delay(350); // Let the existing selected-profile reveal settle before visual QA.
    await screenshot(`delight-calendar-empty-${width}-${bn?'bn':'en'}`,false);
    await evaluate("import('./visits.mjs').then(({initVisits})=>initVisits(document,{countVisit:async()=>12483,schedule:fn=>fn()}))");
    await waitFor("!document.getElementById('site-visits').hidden");
    await evaluate("document.querySelector('footer').scrollIntoView({block:'end'})");
    assert.match(await evaluate("document.getElementById('site-visits').textContent"),bn?/গণনা চলছে/:/site visits and counting/);
    await screenshot(`delight-counter-fixture-${width}-${bn?'bn':'en'}`,false);
    await evaluate("window.scrollTo(0,0)");
    await screenshot(`delight-hero-${width}-${bn?'bn':'en'}`,false);
    const mobileIdle=await evaluate("JSON.stringify(document.getElementById('dhaak-toggle').getBoundingClientRect().toJSON())");
    await playDhaak();
    await waitFor("document.getElementById('dhaak-video').style.visibility === 'visible'");
    assert.equal(await evaluate("JSON.stringify(document.getElementById('dhaak-toggle').getBoundingClientRect().toJSON())"),mobileIdle);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.dhaak-idle-icon')).visibility"),'hidden');
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
    assert.equal(await evaluate("document.getElementById('dhaak-toggle').getAttribute('aria-label')"),bn?'ঢাক থামান':'Stop dhaak');
    assert.equal(await evaluate("document.getElementById('dhaak-toggle').innerText.trim()"),'');
    await screenshot(`delight-animation-${width}-${bn?'bn':'en'}`,false);
    await evaluate("document.getElementById('dhaak-toggle').click()");
  }
  assert.ok(dhaakRequests>0);
  assert.ok(dhaakVideoRequests>0);
  await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await command('Page.navigate',{url:'http://127.0.0.1:8000/corrections.html?event=WBFS-aaaaaaaaaaaa'});
  await waitFor("document.querySelector('#puja-correction-action a') !== null");
  assert.equal(await evaluate("new URL(location.href).searchParams.get('event')"),'WBFS-aaaaaaaaaaaa');
  assert.equal(await evaluate("document.querySelectorAll('#correction-link,#source-link,a[href*=\"issues/new\"]').length"),0);
  assert.equal(await evaluate("document.querySelector('[data-evidence-context]').textContent.includes('Public Food Safety correction submissions are temporarily closed')"),true);
  await screenshot('corrections-desktop',false);
  assert.deepEqual(runtimeErrors, []);
  assert.equal(placesRequests, 0);
  assert.equal(osmRequests, 0);
  console.log(`Google map script loads: ${mapScriptLoads}; visitor Places requests: ${placesRequests}; visitor OSM requests: ${osmRequests}`);
  assert.equal(JSON.parse(readFileSync(resolve(root, 'data/events.json'), 'utf8')).record_count, original.record_count);
  console.log('Browser smoke passed: desktop/mobile dataset state, policy pages, fixture rendering, chart/search filters, source links, XSS text handling, stable detail URL; no runtime exceptions.');
  console.log('Screenshots: .cache/browser-smoke/{zero-desktop,zero-mobile,synthetic-filter}.png');
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    try { await command('Browser.close'); } catch { /* Browser closes its transport. */ }
    socket.close();
  }
  processChrome.kill('SIGTERM');
}

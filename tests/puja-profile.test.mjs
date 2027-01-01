import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveLocation, publicationLabel } from '../site/puja-location.mjs';
import { profileView, renderProfile } from '../site/puja-profile.mjs';
import { pandalMarkers } from '../site/map-host.mjs';
import { nearestPujas, directionsURL } from '../site/global-puja.mjs';
import { combineFood, publicFood } from '../site/nearby-food.mjs';
import { parsePlaces, searchPandals } from '../site/puja.mjs';
const year = new Date().getUTCFullYear();
test('shared static/operator effective location contract',()=>{
  for(const c of JSON.parse(readFileSync('tests/fixtures/puja_locations.json','utf8'))) {
    const result=effectiveLocation(c.record,2026);
    assert.deepEqual(Object.fromEntries(Object.keys(c.expected).map(k=>[k,result[k]])),c.expected,c.label);
  }
});
const loc = {venue:'Reviewed Hall',address:'1 Fixture Street',latitude:51.5,longitude:0,coordinate_source:'https://example.org/venue',coordinate_precision:'venue'};
const evidence = {source_url:'https://example.org',source_title:'Organizer',publisher:'Fixture',quote:'Fixture Durga Puja'};
const p = {pandal_id:'fixture',name:'Fixture Puja',region_id:'london',city:'London',...loc,sources:[evidence],edition:{year,confirmed:true,venue_reviewed:true,location:loc,start_date:`${year}-10-17`,timezone:'Europe/London'}};
for (const [at, current, expectedIDs] of [
  ['2025-12-31T23:59:59Z', false, ['pandal-legacy']],
  ['2026-12-31T23:59:59Z', true, ['pandal-fixture', 'pandal-legacy']],
  ['2027-01-01T00:00:00Z', false, ['pandal-legacy']],
  ['2030-01-01T00:00:00Z', false, ['pandal-legacy']],
]) test(`annual identity survives ${at}; proximity uses only eligible anchors`, t => {
  t.mock.timers.enable({apis:['Date'],now:new Date(at)});
  const annual = {...p,area:'Fixture area',edition:{...p.edition,year:2026,start_date:'2026-10-17'}};
  const records = [annual, {...annual,pandal_id:'legacy',edition:null},
    {...annual,pandal_id:'withheld',edition:{...annual.edition,location:null}},
    {...annual,pandal_id:'unlocated',edition:null,latitude:null,longitude:null}];
  const before = JSON.stringify(records);
  const parsed = parsePlaces({schema_version:'places-1',association_semantics:'historical_discovery_not_current_proximity',
    pandals:[],restaurants:[],associations:[]},{records});
  assert.equal(searchPandals(parsed.index,'Fixture Puja').length,4);
  assert.deepEqual(pandalMarkers(records).map(m=>m.id),expectedIDs);
  assert.deepEqual(nearestPujas(records,{latitude:51.5,longitude:0}).map(r=>`pandal-${r.pandal.pandal_id}`),expectedIDs);
  assert.equal(!!directionsURL(annual),current);
  assert.equal(directionsURL(records[1]),null);
  const osm={schema_version:'food-osm-1',license:'ODbL-1.0',attribution_url:'https://www.openstreetmap.org/copyright',
    snapshot_id:'fixture',pois:[{poi_id:'osm:node:1',provider:'osm',osm_type:'node',osm_id:1,
      source_url:'https://www.openstreetmap.org/node/1',latitude:51.5,longitude:0,name:'Fixture Cafe',category:'cafe'}],
    coverage:[{pandal_id:'fixture',status:'snapshot',radius_m:600,anchor_key:'51.5000000,0.0000000'}],
    associations:[{pandal_id:'fixture',poi_id:'osm:node:1',provider:'osm',source_snapshot:'fixture',distance_m:0}]};
  const food=combineFood(parsed,osm,{schema_version:'food-provider-1',provider:'osm'});
  assert.equal(publicFood(food,annual).named_public_count,current?1:0);
  assert.equal(food.osmCoverage.has('fixture'),current);
  assert.equal(profileView(annual,{label:'London'}).dates !== null,current);
  assert.equal(JSON.stringify(records),before);
});
test('two derived tiers never promote a fetch or unsupported date/venue',()=>{
  assert.match(publicationLabel({...p,edition:null}),/^Source-listed/);
  assert.match(publicationLabel({...p,edition:{...p.edition,location:null}}),/event confirmed/);
  assert.match(publicationLabel(p),/venue\/date reviewed/);
  assert.match(publicationLabel(p,year+1),/^Source-listed/);
});
test('edition anchor is atomic across world map, Near Me and directions',()=>{
  const moved={...p,edition:{...p.edition,location:{...loc,latitude:52}}};
  assert.equal(pandalMarkers([moved])[0].lat,52);
  assert.equal(nearestPujas([moved],{latitude:52,longitude:0})[0].distance,0);
  assert.equal(new URL(directionsURL(moved)).searchParams.get('destination'),'52,0');
  for (const edition of [{...p.edition,location:null},{...p.edition,year:year-1}]) {
    const stale={...p,edition}; assert.equal(pandalMarkers([stale]).length,0);
    assert.equal(nearestPujas([stale],{latitude:51.5,longitude:0}).length,0);
    assert.equal(directionsURL(stale),null);
  }
  const approximate={...p,edition:{...p.edition,location:{...loc,coordinate_precision:'street'}}};
  assert.equal(pandalMarkers([approximate]).length,1);
  assert.equal(nearestPujas([approximate],{latitude:51.5,longitude:0}).length,0);
  assert.equal(directionsURL(approximate),null);
});
test('missing override coordinates do not inherit previous venue; historical facts stay labelled',()=>{
  const next={...p,edition:{...p.edition,location:{venue:'New hall',address:'New address'}}};
  assert.equal(effectiveLocation(next).map_eligible,false);
  assert.equal(effectiveLocation(next).venue,'New hall');
  assert.equal(effectiveLocation(p,year+1).status,'historical');
});
test('reviewed edition address gives keyless directions without inheriting legacy coordinates',()=>{
  const location={venue:'St. Mary’s & Community Hall',address:'12 Church Road, London SW1 1AA',city:'London',evidence:[evidence]};
  const addressOnly={...p,edition:{...p.edition,location}};
  const url=new URL(directionsURL(addressOnly));
  assert.equal(url.origin,'https://www.google.com');
  assert.equal(url.pathname,'/maps/dir/');
  assert.deepEqual([...url.searchParams.keys()],['api','destination']);
  assert.equal(url.searchParams.get('api'),'1');
  assert.equal(url.searchParams.get('destination'),`${location.venue}, ${location.address}, London`);
  assert.equal(effectiveLocation(addressOnly).map_eligible,false);
  for(const record of [
    {...addressOnly,enabled:false},
    {...addressOnly,edition:{...addressOnly.edition,confirmed:false}},
    {...addressOnly,edition:{...addressOnly.edition,venue_reviewed:false}},
    {...addressOnly,edition:{...addressOnly.edition,year:year-1}},
    {...addressOnly,edition:{...addressOnly.edition,location:{...location,evidence:[]}}},
    {...addressOnly,edition:{...addressOnly.edition,location:{...location,address:''}}},
    {...addressOnly,edition:{...addressOnly.edition,location:{...location,latitude:51.5}}},
  ]) assert.equal(directionsURL(record),null);
});
test('profile hides stale programme notes and absent optional facts',()=>{
  const notes=[{title:'Programme',text:'Fixture',evidence:[evidence]}];
  const rich={...p,edition:{...p.edition,programme_notes:notes},official_links:[{kind:'website',url:'https://example.org',evidence}]};
  assert.equal(profileView(rich,{label:'London'}).notes.length,1);
  assert.equal(profileView(rich,{label:'London'},[],year+1).notes.length,0);
  assert.equal(profileView({...p,edition:null},{label:'London'}).dates,null);
  assert.equal(profileView({...p,official_links:[{kind:'website',url:'javascript:alert(1)',evidence}]},{label:'London'}).links.length,0);
});
test('moved-edition food ignores a snapshot associated against the old anchor',()=>{
  const moved={...p,edition:{...p.edition,location:{...loc,latitude:52}}};
  const legacy={pandals:[moved],groups:new Map()};
  const osm={schema_version:'food-osm-1',license:'ODbL-1.0',attribution_url:'https://www.openstreetmap.org/copyright',snapshot_id:'s',pois:[],associations:[],coverage:[{pandal_id:'fixture',status:'snapshot',radius_m:600,anchor_key:'51.5000000,0.0000000'}]};
  assert.equal(combineFood(legacy,osm,{schema_version:'food-provider-1',provider:'osm'}).osmCoverage.size,0);
  osm.coverage[0].anchor_key='52.0000000,0.0000000';
  assert.equal(combineFood(legacy,osm,{schema_version:'food-provider-1',provider:'osm'}).osmCoverage.size,1);
});
// Minimal DOM fixture tests semantic structure without adding a browser framework.
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.attributes={};}
  append(...items){this.children.push(...items);}
  setAttribute(k,v){this.attributes[k]=v;}
  addEventListener(){}
}
const doc={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text,children:[]})};
const flatten=n=>[n,...n.children.flatMap(flatten)];
test('Puja reports reuse only the configured Google Form; missing config stays on Puja instructions',()=>{
  const form='https://forms.gle/DfebWArXd7AFtH9d7';
  for (const bn of [false,true]) {
    const card=renderProfile(p,{label:'London'},[],bn,doc,form);
    const report=flatten(card).find(n=>n.className==='profile-report');
    assert.equal(report.href,form); assert.equal(report.target,'_blank'); assert.equal(report.rel,'noopener noreferrer');
    assert.equal(report.textContent,bn?'স্থান/তারিখ সংশোধন জানান':'Report changed venue/date');
    for (const config of [null,'https://github.com/example/issues/new']) {
      const fallback=flatten(renderProfile(p,{label:'London'},[],bn,doc,config)).find(n=>n.className==='profile-report');
      assert.equal(fallback.href,`corrections.html${bn?'?lang=bn':''}#puja-corrections`);
      assert.doesNotMatch(fallback.href,/github|issues/);
    }
  }
});
test('profile shows Directions only for qualified current locations and keeps all other actions',()=>{
  const official_links=[{kind:'website',url:'https://example.org',evidence}];
  for(const edition of [p.edition,null,{...p.edition,year:year-1},{...p.edition,venue_reviewed:false},{...p.edition,location:null}]) {
    const nodes=flatten(renderProfile({...p,edition,official_links},{label:'London'},[],false,doc));
    const direction=nodes.find(n=>n.textContent==='Directions');
    assert.equal(!!direction,edition===p.edition);
    if(direction) {
      assert.equal(new URL(direction.href).searchParams.get('destination'),'51.5,0');
      assert.equal(direction.target,'_blank');
      assert.equal(direction.rel,'noopener noreferrer');
    }
    assert.equal(nodes.find(n=>n.textContent==='Official site').href,'https://example.org/');
    assert.ok(nodes.some(n=>n.textContent==='Share Puja'));
    assert.ok(nodes.some(n=>n.textContent==='Report changed venue/date'));
  }
});
test('owner endorsement is not rendered as an organizer quotation',()=>{
  const source={...evidence,evidence_kind:'owner_attestation',quote:'Owner approved submitted identity.'};
  const text=flatten(renderProfile({...p,edition:null,sources:[source]}, {label:'London'},[],false,doc))
    .map(n=>n.textContent).join(' ');
  assert.match(text,/Owner review: Owner approved submitted identity/);
  assert.ok(!text.includes('“Owner approved'));
});
test('profile article, actions, nested provenance and programme are not restaurant rows',()=>{
  const rich={...p,about:{text:'Source-backed introduction',evidence:[evidence]},organizer:'Fixture Association',official_links:[{kind:'website',url:'https://example.org',evidence}],edition:{...p.edition,programme_notes:[{title:'Music',text:'Sourced concert',evidence:[evidence]}]}};
  const card=renderProfile(rich,{label:'London'},[],false,doc); const nodes=flatten(card); const text=nodes.map(n=>n.textContent).join(' ');
  assert.equal(card.tag,'article'); assert.match(text,/Reviewed Hall/); assert.match(text,/1 Fixture Street/);
  for(const label of ['Directions','Official site','Share Puja','Report changed venue/date','More about this Puja','Read source provenance','Music']) assert.ok(text.includes(label));
  assert.equal(nodes.filter(n=>n.tag==='details').length,2);
  assert.ok(!text.includes('Nearby food'));
  const sparse=flatten(renderProfile({...p,edition:null},{label:'London'},[],true,doc)).map(n=>n.textContent).join(' ');
  assert.ok(!sparse.includes('undefined') && !sparse.includes('null'));
});

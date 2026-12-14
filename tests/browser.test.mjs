import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {paperTrade, discrepancy, routeOptions, routeSegments, rowsAt, visible} from '../web/trace.mjs';

const data = JSON.parse(readFileSync(new URL('../web/case.json', import.meta.url)));

test('subset slider covers all 10,201 possible integer pairs', () => {
  let flagged = 0;
  for (let a=0; a<=100; a++) {
    for (let b=0; b<=100; b++) {
      const gap = discrepancy(a,b);
      assert.equal(gap, b<=a ? 0 : b-a);
      flagged += Number(gap>0);
    }
  }
  assert.equal(flagged, 5050);
  for (const v of [0.5,'80',-1,101,null,NaN]) assert.throws(()=>discrepancy(50,v), RangeError);
});

test('current, stale and superseded rows partition the visible log at every checkpoint', () => {
  for (const snapshot of data.snapshots) {
    const all = rowsAt(data, snapshot, 'all');
    const active = rowsAt(data, snapshot, 'current');
    const stale = rowsAt(data, snapshot, 'stale');
    const superseded = rowsAt(data, snapshot, 'superseded');
    assert.equal(active.length, data.nodes.length);
    assert.equal(all.length, snapshot.sequence);
    assert.equal(all[0].event.sequence_number, snapshot.sequence);
    assert.equal(all.length, active.length + stale.length + superseded.length);
    assert.deepEqual(stale.map(r => r.event.sequence_number), snapshot.stale);
    const p = id => active.find(r => r.event.entity_id === id).event.payload.probability;
    assert.equal(discrepancy(p('base'),p('upper')),snapshot.violations[0]?.points ?? 0);
    assert.equal(p('base'),55);
  }
});

test('browser filter and Python traversal agree across every view and every endpoint', () => {
  for (const [mode, scenarios] of Object.entries(data.routes)) {
    for (const [threshold, targets] of Object.entries(scenarios)) {
      const shown = data.edges.filter(e => visible(e,mode,+threshold));
      assert.ok(shown.some(e=>e.link_type==='subset'));
      // Independent iterative enumeration, ending at every reachable node.
      const queue = [[data.origin]], observed = {};
      while (queue.length) {
        const path = queue.shift(), id = path.at(-1);
        (observed[id] ??= []).push(path.join('/'));
        for (const e of shown) {
          if (e.from_node_id === id && e.link_type!=='subset' && !path.includes(e.to_node_id)) {
            queue.push([...path,e.to_node_id]);
          }
        }
      }
      assert.deepEqual(Object.keys(targets).sort(), Object.keys(observed).sort());
      for (const n of data.nodes) {
        const options = routeOptions(data,n.id,mode,threshold);
        assert.deepEqual(options.map(r=>r.path.join('/')).sort(), (observed[n.parent_node_id || n.id] ?? []).sort());
        let last = 101;
        for (const {path, minimum} of options) {
          const links = routeSegments(data,path);
          assert.equal(minimum, Math.min(100,...links.map(e=>e.composite_strength)));
          assert.ok(minimum <= last);
          last = minimum;
        }
      }
    }
  }
});

test('the subset check remains available with no visible route to the endpoint', () => {
  const sub = data.edges.find(e => e.link_type==='subset');
  assert.equal(visible(sub,'dependencies',90),true);
  assert.deepEqual(routeOptions(data,'upper','dependencies','90'),[]);
  assert.equal(data.snapshots[1].violations[0].points,13);
});

test('each receipt selects only its own ask and latest eligible forecast', () => {
  const actual = data.snapshots.map(s => paperTrade(data, s));
  assert.deepEqual(actual.map(t => t.status), ['Watch', 'Blocked', 'Blocked', 'Paper only']);
  assert.deepEqual(actual.map(t => t.ask), [24, 30, 29, 26]);
  assert.deepEqual(actual.map(t => t.forecast), [24, 68, 68, 31]);
  assert.deepEqual(actual.map(t => t.edge), [-1, null, null, 4]);
  assert.deepEqual(actual.map(t => t.quantity), [0, 0, 0, 25]);
  assert.equal(actual.at(-1).yes, 1825);
  assert.equal(actual.at(-1).no, -675);
});

test('loss cap, depth and integer settlement accounting hold for all 2,501 cent caps', () => {
  for (const point of data.snapshots) {
    for (let cap = 0; cap <= 2500; cap++) {
      const t = paperTrade(data, point, cap);
      assert.ok(t.cost <= cap);
      assert.ok(t.quantity <= t.available);
      assert.equal(t.cost, t.quantity * (t.ask + 1));
      assert.ok(t.no === -t.cost);
      assert.equal(t.yes - t.no, t.quantity * 100);
      if (point.sequence === 10) assert.equal(t.quantity, Math.min(25, Math.floor(cap / 27)));
      else assert.equal(t.quantity, 0);
    }
  }
});

test('reject future information, mismatched quotes and invalid inputs', () => {
  const point = data.snapshots[0];
  assert.throws(() => paperTrade(data, {...point, quote:data.snapshots[1].quote}));
  assert.throws(() => paperTrade(data, {...point, latest:{...point.latest, upper:10}}));
  assert.throws(() => paperTrade({...data, synthetic:false}, point));
  for (const bad of [-1, 12.5, 2501, NaN, '100']) {
    assert.throws(() => paperTrade(data, point, bad), RangeError);
  }
  const corrected = data.snapshots[3];
  const withAsk = (ask, available) => paperTrade(data, {...corrected,
    quote:{...corrected.quote, ask_cents:ask, available}});
  assert.equal(withAsk(27,1).quantity, 1);
  assert.equal(withAsk(28,1).status, 'Watch');
  assert.equal(withAsk(26,0).status, 'No liquidity');
});

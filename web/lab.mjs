import {paperTrade, discrepancy, rowsAt, routeOptions, visible, routeSegments} from './trace.mjs';

const $ = id => document.getElementById(id);
const time = utc => utc.slice(11, 16);
const text = (id, value) => { $(id).textContent = value; };
const tag = (name, label) => {
  const el = document.createElement(name);
  if (label != null) el.textContent = label;
  return el;
};
const icon = {
  demand: '<path d="M3 20h18M5 16v-3m5 3V9m5 7v-5m5 5V4"/>',
  outlook: '<path d="m3 17 6-6 4 4 8-10M14 5h7v7"/>',
  volume: '<path d="M3 9v6m4-9v12m5-16v20m5-15v10m4-8v6"/>',
  base: '<path d="M3 20V4m0 16h18M7 13h13M7 17v-2m5 2V8m5 9V5"/>',
  upper: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  flow: '<path d="M2 8h18l-4-4m4 4-4 4m6 4H4l4-4m-4 4 4 4"/>',
  rally: '<path d="M3 18 9 9l4 3 8-8m-6 0h6v6M3 22l6-7 4 3 6-6"/>',
};
const captions = ['Baseline','Mismatch','Late report','Correction'];
const guide = [
  'At 08:06 the YES forecast is 24%. The ask and fee total 25¢, leaving no positive edge.',
  'Select Close ≥ 105 to see which forecast used the wrong settlement rule. Open Risk check to inspect the block.',
  'Report 9 arrived at 08:15. Its 07:58 observation predates the 08:03 estimate, so the mismatch remains.',
  'The correction uses the closing price. Open Risk check and lower the maximum loss to see the position shrink.',
];
let data, nodes;
let step = 1, target = 'base', routeIndex = 0, view = 'map';
const snapshot = () => data.snapshots[step];
const eventAt = sequence => data.events[sequence - 1];
const update = id => eventAt(snapshot().latest[id]);
const estimate = id => update(id).payload.probability;
const routes = () => routeOptions(data, target, $('mode').value, $('limit').value);

function syncCheck() {
  for (const id of ['base', 'upper']) {
    document.querySelector('output[for="' + id + '"]').value = $(id).value + '%';
  }
  const gap = discrepancy(+$('base').value, +$('upper').value);
  text('sim', gap ? 'Mismatch of ' + gap + (gap === 1 ? ' point.' : ' points.')
    : 'Passes the subset check. The higher threshold is no more likely.');
}

function resetCheck() {
  for (const id of ['base', 'upper']) $(id).value = estimate(id);
  syncCheck();
}

function renderAlert() {
  const issue = snapshot().violations[0];
  $('alert').classList.toggle('issue', Boolean(issue));
  text('alertIcon', issue ? '!' : '✓');
  text('status', issue ? issue.points + '-point mismatch.' : 'Estimates align.');
  text('reason', issue ? 'The ≥ 105 estimate (' + estimate('upper') + '%) exceeds the ≥ 100 estimate (' +
    estimate('base') + '%).' : 'The ≥ 105 estimate (' + estimate('upper') + '%) is within the ≥ 100 estimate (' +
    estimate('base') + '%).');
}

function renderTicket() {
  const cap = +$('cap').value;
  const t = paperTrade(data, snapshot(), cap);
  const cash = v => (v < 0 ? '−' : '') + '$' + (Math.abs(v) / 100).toFixed(2);
  const cents = v => (v > 0 ? '+' : '') + v + '¢';
  text('quote', t.ask + '¢ × ' + t.available);
  text('forecast', t.forecast + '%');
  text('edge', t.edge == null ? 'Withheld' : cents(t.edge));
  text('decision', t.quantity ? t.quantity + ' YES' : t.status);
  $('decision').dataset.state = t.status;
  text('capAmount', cash(cap));
  $('cap').setAttribute('aria-valuetext', cash(cap));
  text('cost', cash(t.cost));
  text('yes', cash(t.yes));
  text('no', cash(t.no));
  const affordable = Math.floor(cap / t.price);
  const detail = {
    Blocked: 'The forecasts conflict. The system withholds the edge and models zero exposure. Select Correction to replay the revised inputs.',
    Watch: 'The forecast payout falls short of the required 3¢ net edge.',
    'No liquidity': 'There are no contracts available at this ask.',
    'Over cap': 'The loss cap cannot cover even one contract with its fee.',
    'Paper only': 'The cap covers ' + affordable + (affordable === 1 ? ' contract.' : ' contracts.') +
      ' The quote offers ' + t.available + ' at this price.'
  };
  const math = t.edge == null ? '' : t.forecast + '¢ expected payout − ' + t.ask + '¢ ask − ' + t.fee + '¢ fee = ' + cents(t.edge) + '. ';
  text('decisionNote', math + detail[t.status]);
}

function renderLog() {
  const filter = $('filter').value;
  const rows = rowsAt(data, snapshot(), filter);
  $('rows').replaceChildren();
  $('empty').hidden = rows.length > 0;
  text('logIntro', 'Received by ' + time(eventAt(snapshot().sequence).timestamp) +
    ' UTC, newest first. Select a signal to view its current estimate at this checkpoint.');
  for (const {event, status} of rows) {
    const tr = tag('tr'), p = event.payload;
    const link = tag('button', nodes.get(event.entity_id).title);
    link.addEventListener('click', () => {
      target = event.entity_id;
      routeIndex = 0;
      setView('map');
      $('node-' + target).focus();
    });
    const source = tag('td');
    const correction = event.causation_id
      ? ' · Corrects #' + data.events.find(e => e.id === event.causation_id).sequence_number : '';
    source.append(tag('strong', p.source + correction), p.note);
    const signal = tag('td');
    signal.append(link);
    tr.append(tag('td', '#' + event.sequence_number), tag('td', time(event.timestamp)),
      tag('td', time(p.observed_at)), signal, tag('td', p.probability + '%'), source, tag('td', status));
    tr.lastChild.className = status;
    Array.from(tr.children).forEach((td, i) => td.dataset.label = document.querySelectorAll('th')[i].textContent);
    $('rows').append(tr);
  }
}

function detail(path) {
  const selected = nodes.get(target), p = update(target).payload;
  text('title', selected.title);
  text('prob', p.probability + '%');
  text('meaning', selected.description);
  text('byline', p.source + ' ');
  $('byline').append(tag('span', '· ' + time(p.observed_at)));
  text('note', p.note);
  const total = routes().length;
  $('pager').hidden = total < 2;
  text('page', (routeIndex + 1) + '/' + total);
  const body = $('trace');
  body.replaceChildren();
  if (target === data.origin) {
    body.append(tag('p', 'This is the starting signal. Choose a downstream estimate to inspect its route.'));
    return;
  }
  if (selected.parent_node_id) {
    body.append(tag('p', 'The route ends at the ≥ 100 forecast. The ≥ 105 link tests consistency only.'));
  }
  if (!path.length) {
    body.append(tag('p', 'No route passes these filters. Lower the minimum score or include timing links.'));
    return;
  }
  body.append(tag('strong', nodes.get(path[0]).title));
  for (const edge of routeSegments(data, path)) {
    const line = tag('strong', nodes.get(edge.to_node_id).title);
    const score = tag('small', edge.composite_strength + '/100');
    line.append(score);
    body.append(tag('p', edge.rationale), line);
  }
}

function renderMap() {
  const path = routes()[routeIndex]?.path ?? [];
  for (const node of data.nodes) {
    const button = $('node-' + node.id);
    button.querySelector('strong').textContent = estimate(node.id) + '%';
    button.classList.toggle('route', path.includes(node.id));
    button.classList.toggle('flag', Boolean(snapshot().violations.length && node.id === 'upper'));
    button.setAttribute('aria-pressed', String(node.id === target));
  }
  detail(path);
  draw();
}

function draw() {
  if (view !== 'map') return;
  const vertical = matchMedia('(max-width: 730px)').matches;
  const svg = $('paths'), scene = svg.getBoundingClientRect();
  const point = (id, start, edge) => {
    // Fan out links at each end so the heads of parallel routes stay visible.
    const end = start ? 'from_node_id' : 'to_node_id';
    const incident = data.edges.filter(item => item[end] === id);
    const shift = (incident.indexOf(edge) - (incident.length - 1) / 2) * 20;
    const r = $('node-' + id).getBoundingClientRect();
    const side = start ? 1 : -1;
    return [
      (r.left + r.right) / 2 - scene.left + (vertical ? shift : (r.width/2 + 3) * side),
      (r.top + r.bottom) / 2 - scene.top + (vertical ? (r.height/2 + 3) * side : shift)
    ];
  };
  const active = new Set(routeSegments(data, routes()[routeIndex]?.path ?? []));
  const colors = {route:'#204ed0', dependency:'#9ba9c1', timing:'#8994a8', subset:'#bb681e'};
  const marker = ([name, fill]) =>
    '<marker markerUnits="userSpaceOnUse" id="tip-' + name +
    '" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">' +
    '<path d="M0 0L8 4L0 8Z" fill="' + fill + '"/></marker>';
  svg.innerHTML = '<defs>' + Object.entries(colors).map(marker).join('') + '</defs>';
  for (const edge of data.edges) {
    if (!visible(edge, $('mode').value, +$('limit').value)) continue;
    const [x, y] = point(edge.from_node_id, true, edge), [u, v] = point(edge.to_node_id, false, edge);
    const style = active.has(edge) ? 'route' : edge.link_type;
    const dx = vertical ? 0 : (u - x) * .58;
    const dy = vertical ? (v - y) * .58 : 0;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', ['M', x, y, 'C', x+dx, y+dy, u-dx, v-dy, u, v].join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke-width', active.has(edge) ? 2.4 : 1.7);
    line.setAttribute('stroke', colors[style]);
    if (edge.link_type !== 'dependency') {
      line.setAttribute('stroke-dasharray', edge.link_type === 'subset' ? '2 3' : '6 4');
    }
    line.setAttribute('marker-end','url(#tip-' + style + ')');
    svg.append(line);
  }
}

function setView(name) {
  view = name;
  const onMap = name === 'map';
  $('map').hidden = $('filters').hidden = !onMap;
  $('ledger').hidden = $('logFilters').hidden = onMap;
  $('mapBtn').setAttribute('aria-pressed', String(onMap));
  $('logBtn').setAttribute('aria-pressed', String(!onMap));
  if (onMap) renderMap();
  else renderLog();
}

function checkpoint(index) {
  step = index;
  Array.from($('timeline').children).forEach((b, i) => b.setAttribute('aria-pressed', String(i === step)));
  text('count', snapshot().sequence);
  text('guide', guide[step]);
  resetCheck();
  renderAlert();
  renderTicket();
  setView(view);
}

function initialize() {
  nodes = new Map(data.nodes.map(n => [n.id, n]));
  data.snapshots.forEach((s, i) => {
    const button = tag('button');
    button.append(tag('span', time(eventAt(s.sequence).timestamp)), tag('strong', captions[i]));
    button.addEventListener('click', () => checkpoint(i));
    $('timeline').append(button);
  });
  for (const n of data.nodes) {
    const button = tag('button');
    button.id = 'node-' + n.id;
    button.className = 'node';
    button.setAttribute('aria-controls','detail');
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon[n.id] + '</svg>';
    button.append(tag('strong'), tag('span', n.title));
    const set = (key, v) => button.style.setProperty(key, v + '%');
    set('--x', 10 + n.column * 80/3);
    set('--y', 25 + n.row * 25);
    set('--vx', 25 + n.row * 25);
    set('--vy', 12.5 + n.column * 25);
    button.addEventListener('click', () => {
      target = n.id;
      routeIndex = 0;
      renderMap();
      if (matchMedia('(max-width: 730px)').matches) {
        $('detail').scrollIntoView({block:'nearest'});
      }
    });
    $('scene').append(button);
  }
  for (const id of ['mode','limit']) $(id).addEventListener('change', () => {
    routeIndex = 0;
    renderMap();
  });
  for (const [id, change] of [['next',1],['previous',-1]]) $(id).addEventListener('click', () => {
    const count = routes().length;
    if (count > 1) {
      routeIndex = (routeIndex + change + count) % count;
      renderMap();
    }
  });
  $('cap').value = data.contract.default_cap_cents;
  $('cap').addEventListener('input', renderTicket);
  $('resetCap').addEventListener('click', () => {
    $('cap').value = data.contract.default_cap_cents;
    renderTicket();
  });
  $('inspect').addEventListener('click', () => {
    const open = $('ticket').hidden;
    $('ticket').hidden = !open;
    $('inspect').setAttribute('aria-expanded', String(open));
    $('inspect').querySelector('span').textContent = open ? '−' : '+';
  });
  $('test').addEventListener('click', () => {
    const open = $('sandbox').hidden;
    $('sandbox').hidden = !open;
    $('test').setAttribute('aria-expanded', String(open));
    $('test').querySelector('span').textContent = open ? '−' : '+';
  });
  for (const id of ['base','upper']) $(id).addEventListener('input', syncCheck);
  $('reset').addEventListener('click', resetCheck);
  $('filter').addEventListener('change', renderLog);
  $('mapBtn').addEventListener('click', () => setView('map'));
  $('logBtn').addEventListener('click', () => setView('ledger'));
  $('loading').hidden = true;
  $('app').hidden = false;
  checkpoint(step);
  new ResizeObserver(draw).observe($('scene'));
}

try {
  const response = await fetch('./case.json');
  if (!response.ok) throw Error('Missing trace');
  data = await response.json();
  initialize();
} catch (error) {
  console.error(error);
  $('app').hidden = true;
  $('loading').hidden = false;
  text('loading','Could not open the replay. Reload the page or read the case on GitHub.');
}

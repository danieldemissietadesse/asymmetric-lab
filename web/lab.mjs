import {discrepancy, rowsAt, routeOptions, visible, routeSegments} from './trace.mjs';

const $ = id => document.getElementById(id);
const time = utc => utc.slice(11, 16);
const text = (id, value) => { $(id).textContent = value; };
const tag = (name, label) => {
  const el = document.createElement(name);
  if (label != null) el.textContent = label;
  return el;
};
const icon = {
  wind: '<path d="M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M5 16h9a3 3 0 1 1-3 3"/>',
  berth: '<path d="M12 8v13m-5-10h10M2 13q1 7 10 8 9-1 10-8m-20 0 4 2m16-2-4 2"/><circle cx="12" cy="5" r="3"/>',
  crane: '<path d="M2 21h11M5 21V3l15 5H2l3-5M10 21V8M5 14l5-6m-5 6 5 6m8-12v6a2.5 2.5 0 1 1-2.5 2.5"/>',
  day: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  two: '<path d="M3 11a9 9 0 1 1 1.5 6M3 5v6h6m3-5v6l4 2"/>',
  rail: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14m-7-8v8M8 14h1m6 0h1M8 18l-3 3m11-3 3 3"/>',
  line: '<path d="M2 21V4h4l1 8 7-5v5l8-5v14ZM6 16h1m4 0h1m4 0h1"/>',
};
const captions = ['Baseline','Mismatch','Late report','Correction'];
const guide = [
  'At 08:06 all seven estimates have arrived. Move to the next checkpoint to see what the carrier changes.',
  'Compare the two delay estimates. Select any signal to trace it, or open the event log to inspect its source.',
  'Report 9 reached dispatch at 08:15. Its 07:58 observation predates the current 08:03 estimate, so the mismatch remains.',
  'Report 10 corrects the scope of the earlier estimate. The log retains both the original and the correction.',
];
let data, nodes;
let step = 1, target = 'day', routeIndex = 0, view = 'map';
const snapshot = () => data.snapshots[step];
const eventAt = sequence => data.events[sequence - 1];
const update = id => eventAt(snapshot().latest[id]);
const estimate = id => update(id).payload.probability;
const routes = () => routeOptions(data, target, $('mode').value, $('limit').value);

function syncCheck() {
  for (const id of ['day', 'two']) {
    document.querySelector('output[for="' + id + '"]').value = $(id).value + '%';
  }
  const gap = discrepancy(+$('day').value, +$('two').value);
  text('sim', gap ? 'Mismatch of ' + gap + (gap === 1 ? ' point.' : ' points.')
    : 'Passes the subset check. The 48h estimate is at or below 24h.');
}

function resetCheck() {
  for (const id of ['day', 'two']) $(id).value = estimate(id);
  syncCheck();
}

function renderAlert() {
  const issue = snapshot().violations[0];
  $('alert').classList.toggle('issue', Boolean(issue));
  text('alertIcon', issue ? '!' : '✓');
  text('status', issue ? issue.points + '-point mismatch.' : 'Estimates align.');
  text('reason', issue ? 'The 48h delay estimate (' + estimate('two') + '%) exceeds the 24h estimate (' +
    estimate('day') + '%).' : 'The 48h delay estimate (' + estimate('two') + '%) is within the 24h estimate (' +
    estimate('day') + '%).');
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
    body.append(tag('p', 'The route ends at the 24h estimate. The 48h link only checks consistency.'));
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
    button.classList.toggle('flag', Boolean(snapshot().violations.length && node.id === 'two'));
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
  $('test').addEventListener('click', () => {
    const open = $('sandbox').hidden;
    $('sandbox').hidden = !open;
    $('test').setAttribute('aria-expanded', String(open));
    $('test').querySelector('span').textContent = open ? '−' : '+';
  });
  for (const id of ['day','two']) $(id).addEventListener('input', syncCheck);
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

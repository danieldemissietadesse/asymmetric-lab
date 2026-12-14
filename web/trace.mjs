// Helpers shared by the static reader and browser-neutral tests.
export function discrepancy(parent, child) {
  if ([parent, child].some(x => !Number.isInteger(x) || x < 0 || x > 100)) {
    throw new RangeError('Expected percentages from 0 to 100.');
  }
  return Math.max(0, child - parent);
}

export function rowsAt(data, snapshot, filter) {
  return data.events.slice(0, snapshot.sequence).reverse().map(event => {
    const status = snapshot.stale.includes(event.sequence_number) ? 'stale'
      : snapshot.latest[event.entity_id] === event.sequence_number ? 'current' : 'superseded';
    return {event, status};
  }).filter(row => filter === 'all' || row.status === filter);
}

export function routeOptions(data, target, mode, minimum) {
  const node = data.nodes.find(n => n.id === target);
  // A subset inherits the context of the parent. Never treat it as a scored edge.
  return data.routes[mode][minimum][node.parent_node_id || target] || [];
}

export function visible(edge, mode, minimum) {
  return edge.link_type === 'subset' ||
    ((mode === 'all' || edge.link_type === 'dependency') && edge.composite_strength >= minimum);
}

export function routeSegments(data, path) {
  return path.slice(1).map((target, i) =>
    data.edges.find(e => e.from_node_id === path[i] && e.to_node_id === target));
}

// Replay one hypothetical YES position, independently at each receipt boundary.
// All amounts are integer cents. A YES contract pays 100 cents on settlement.
export function paperTrade(data, snapshot, cap = data.contract.default_cap_cents) {
  const {signal, fee_cents: fee, minimum_edge_cents: minimum} = data.contract;
  const {ask_cents: ask, available, sequence} = snapshot.quote;
  if (!data.synthetic || sequence !== snapshot.sequence) throw Error('Invalid quote boundary');
  if (![cap, ask, available, fee, minimum].every(Number.isSafeInteger) ||
      cap < 0 || cap > 2500 || ask < 1 || ask > 99 || available < 0 ||
      fee < 0 || fee > 99 || minimum < 0 || minimum > 100) throw RangeError('Invalid paper terms');
  const read = id => {
    const seq = snapshot.latest[id], row = data.events[seq - 1];
    if (!row || row.entity_id !== id || seq > sequence || snapshot.stale.includes(seq)) {
      throw Error('Invalid forecast boundary');
    }
    return row.payload.probability;
  };
  const forecast = read(signal);
  const base = read(data.nodes.find(n => n.id === signal).parent_node_id);
  const conflict = discrepancy(base, forecast) > 0 || snapshot.violations.length > 0;
  const price = ask + fee;
  const edge = conflict ? null : forecast - price;
  const status = conflict ? 'Blocked' : edge < minimum ? 'Watch'
    : !available ? 'No liquidity' : price > cap ? 'Over cap' : 'Paper only';
  const quantity = status === 'Paper only' ? Math.min(available, Math.floor(cap / price)) : 0;
  return {forecast, ask, fee, price, edge, status, available, quantity, cost: quantity * price,
    yes: quantity * (100 - price), no: quantity ? -quantity * price : 0};
}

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

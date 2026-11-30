export const TABLE = { width: 720, height: 412, trayHeight: 192 };

const cross = ([ax, ay], [bx, by], [cx, cy]) =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const between = (point, a, b) => cross(a, b, point) === 0 &&
  point.every((value, i) => value >= Math.min(a[i], b[i]) && value <= Math.max(a[i], b[i]));

export const edges = polygon => polygon.map((point, i) => [point, polygon[(i + 1) % polygon.length]]);
export const translate = (polygon, [x, y]) => polygon.map(([px, py]) => [px + x, py + y]);

export function bounds(polygon) {
  const xs = polygon.map(point => point[0]);
  const ys = polygon.map(point => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function fits(polygon, position) {
  const [left, top, right, bottom] = bounds(translate(polygon, position));
  return left >= 0 && top >= 0 && right <= TABLE.width && bottom <= TABLE.height;
}

export function contains(polygon, [x, y]) {
  let inside = false;
  for (const [a, b] of edges(polygon)) {
    if (between([x, y], a, b)) return true;
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) {
      inside = !inside;
    }
  }
  return inside;
}

function areaTwice(polygon) {
  return edges(polygon).reduce((sum, [[x, y], [u, v]]) => sum + x * v - y * u, 0);
}

function counterclockwise(polygon) {
  return areaTwice(polygon) > 0 ? polygon : [...polygon].reverse();
}

function triangulate(polygon) {
  const points = counterclockwise(polygon).filter((point, i, all) =>
    cross(all[(i + all.length - 1) % all.length], point, all[(i + 1) % all.length]) !== 0);
  const triangles = [];
  while (points.length > 3) {
    const ear = points.findIndex((point, i) => {
      const a = points[(i + points.length - 1) % points.length];
      const b = points[(i + 1) % points.length];
      return cross(a, point, b) > 0 && !points.some(other =>
        other !== a && other !== point && other !== b &&
        cross(a, point, other) >= 0 && cross(point, b, other) >= 0 && cross(b, a, other) >= 0);
    });
    if (ear < 0) return [];
    triangles.push([points[(ear + points.length - 1) % points.length], points[ear], points[(ear + 1) % points.length]]);
    points.splice(ear, 1);
  }
  if (points.length === 3) triangles.push(points);
  return triangles;
}

function separated(a, b) {
  return edges(a).some(([p, q]) => b.every(r => cross(p, q, r) <= 0));
}

export function overlaps(a, b) {
  return triangulate(a).some(first => triangulate(b).some(second =>
    !separated(first, second) && !separated(second, first)));
}

// Split shared lines at all relevant vertices, including junctions partway along an edge.
function atomicEdges(polygon, vertices) {
  return edges(polygon).flatMap(([a, b]) => {
    const ordered = [a, ...vertices.filter(p => between(p, a, b) &&
      (p[0] !== a[0] || p[1] !== a[1]) && (p[0] !== b[0] || p[1] !== b[1])), b];
    const axis = a[0] === b[0] ? 1 : 0;
    ordered.sort((p, q) => (p[axis] - q[axis]) * Math.sign(b[axis] - a[axis]));
    return ordered.slice(1).flatMap((p, i) =>
      String(p) === String(ordered[i]) ? [] : [[ordered[i], p]]);
  });
}

const edgeKey = (a, b) => [String(a), String(b)].sort().join(';');

export function inspectFigure(pieces, positions) {
  if (!Array.isArray(positions) || positions.length !== pieces.length ||
      pieces.some((piece, i) => !Array.isArray(positions[i]) || positions[i].length !== 2 ||
        !positions[i].every(value => Number.isInteger(value) && value >= 0 && value <= TABLE.width) ||
        !fits(piece, positions[i]))) return { error: 'Porta tutti i pezzi sul tavolo.' };

  const polygons = pieces.map((piece, i) => translate(piece, positions[i]));
  if (polygons.some((polygon, i) => polygons.slice(i + 1).some(other => overlaps(polygon, other)))) {
    return { error: 'Sposta i pezzi che si sovrappongono.' };
  }

  const [minX, , maxX] = bounds(polygons.flat());
  const mirror = ([x, y]) => [minX + maxX - x, y];
  const points = polygons.flat();
  const vertices = [...points, ...points.map(mirror)];
  const boundary = new Map();
  const connections = polygons.map(() => new Set());
  polygons.forEach((polygon, i) => {
    for (const [a, b] of atomicEdges(polygon, vertices)) {
      const key = edgeKey(a, b);
      const existing = boundary.get(key);
      if (existing) {
        connections[i].add(existing.i);
        connections[existing.i].add(i);
        boundary.delete(key);
      } else {
        boundary.set(key, { a, b, i });
      }
    }
  });

  const connected = new Set([0]);
  for (const index of connected) for (const other of connections[index]) connected.add(other);
  if (connected.size !== pieces.length) return { error: 'Unisci tutti i pezzi lungo un bordo.' };

  if ([...boundary.values()].some(({ a, b }) => !boundary.has(edgeKey(mirror(a), mirror(b))))) {
    return { error: 'La figura non è ancora speculare.' };
  }
  return { axis: (minX + maxX) / 2 };
}

function gcd(a, b) {
  return b ? gcd(b, a % b) : a;
}

function closestEdgePoint([x, y], [ax, ay], [bx, by]) {
  const steps = gcd(Math.abs(bx - ax), Math.abs(by - ay));
  const dx = (bx - ax) / steps;
  const dy = (by - ay) / steps;
  const step = Math.max(0, Math.min(steps, Math.round(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))));
  return [ax + step * dx, ay + step * dy];
}

function sharedLength(a, b) {
  let length = 0;
  for (const [p, q] of edges(a)) for (const [u, v] of edges(b)) {
    if (cross(p, q, u) || cross(p, q, v)) continue;
    const i = p[0] === q[0] ? 1 : 0;
    const span = Math.min(Math.max(p[i], q[i]), Math.max(u[i], v[i])) -
      Math.max(Math.min(p[i], q[i]), Math.min(u[i], v[i]));
    if (span > 0) length += span * Math.hypot(q[0] - p[0], q[1] - p[1]) / Math.abs(q[i] - p[i]);
  }
  return length;
}

// Only inspect the currently placed geometry. Matching the solution plays no part in snapping.
export function snapPosition(piece, position, neighbours, radius) {
  const moving = translate(piece, position);
  const candidates = new Map();
  function offer([x, y], [u, v]) {
    const distance = (x - u) ** 2 + (y - v) ** 2;
    if (distance > radius ** 2) return;
    const candidate = [position[0] + u - x, position[1] + v - y];
    candidates.set(String(candidate), { distance, position: candidate });
  }
  for (const neighbour of neighbours) {
    for (const point of moving) {
      for (const [a, b] of edges(neighbour)) offer(point, closestEdgePoint(point, a, b));
    }
    for (const point of neighbour) {
      for (const [a, b] of edges(moving)) offer(closestEdgePoint(point, a, b), point);
    }
  }
  let best;
  for (const candidate of candidates.values()) {
    if (!fits(piece, candidate.position)) continue;
    const moved = translate(piece, candidate.position);
    const length = neighbours.reduce((total, other) => total + sharedLength(moved, other), 0);
    if (!length || neighbours.some(other => overlaps(moved, other))) continue;
    if (!best || length > best.length + 1e-8 ||
        (Math.abs(length - best.length) <= 1e-8 && candidate.distance < best.distance)) {
      best = { ...candidate, length };
    }
  }
  return best?.position ?? position;
}

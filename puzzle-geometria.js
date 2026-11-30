export const TABLE = { width: 720, height: 412, trayHeight: 260 };
export const MAX_AXIS_TILT = 6;

const EPS = 1e-7;
const JOIN_TOLERANCE = .85;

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

export const normalizeAngle = angle => ((angle % 360) + 360) % 360;
const angleDelta = (a, b) => normalizeAngle(b - a + 180) - 180;

export function validAngles(angles, count) {
  return Array.isArray(angles) && angles.length === count &&
    angles.every(angle => Number.isFinite(angle) && angle >= 0 && angle < 360);
}

function rotation(angle) {
  const radians = angle * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return ([x, y]) => [x * cos - y * sin, x * sin + y * cos];
}

export function rotatePiece(piece, angle) {
  if (!angle) return piece;
  const rotated = piece.map(rotation(angle));
  const [left, top] = bounds(rotated);
  return translate(rotated, [-left, -top]);
}

export function centeredPosition(oldShape, newShape, position) {
  return position.map((value, axis) => value +
    oldShape.reduce((sum, vertex, i) => sum + vertex[axis] - newShape[i][axis], 0) / oldShape.length);
}

export function fits(polygon, position) {
  const [left, top, right, bottom] = bounds(translate(polygon, position));
  return left >= 0 && top >= 0 && right <= TABLE.width + EPS && bottom <= TABLE.height + EPS;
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
    Math.abs(cross(all[(i + all.length - 1) % all.length], point, all[(i + 1) % all.length])) > EPS);
  const triangles = [];
  while (points.length > 3) {
    const ear = points.findIndex((point, i) => {
      const a = points[(i + points.length - 1) % points.length];
      const b = points[(i + 1) % points.length];
      return cross(a, point, b) > EPS && !points.some(other =>
        other !== a && other !== point && other !== b &&
        cross(a, point, other) >= -EPS && cross(point, b, other) >= -EPS && cross(b, a, other) >= -EPS);
    });
    if (ear < 0) return [];
    triangles.push([points[(ear + points.length - 1) % points.length], points[ear], points[(ear + 1) % points.length]]);
    points.splice(ear, 1);
  }
  if (points.length === 3) triangles.push(points);
  return triangles;
}

function separated(a, b, tolerance) {
  return edges(a).some(([p, q]) => {
    const threshold = tolerance * Math.hypot(q[0] - p[0], q[1] - p[1]);
    return b.every(r => cross(p, q, r) <= threshold);
  });
}

export function overlaps(a, b, tolerance = EPS) {
  const triangles = triangulate(b);
  return triangulate(a).some(first => triangles.some(second =>
    !separated(first, second, tolerance) && !separated(second, first, tolerance)));
}

function segment([a, b]) {
  const [x, y] = a;
  const length = Math.hypot(b[0] - x, b[1] - y);
  const dx = (b[0] - x) / length;
  const dy = (b[1] - y) / length;
  return {
    length, dx, dy,
    position: ([u, v]) => dx * (u - x) + dy * (v - y),
    distance: ([u, v]) => dx * (v - y) - dy * (u - x),
    point: t => [x + t * dx, y + t * dy]
  };
}

function coveringInterval(line, [a, b], tolerance) {
  if (Math.abs(line.distance(a)) > tolerance || Math.abs(line.distance(b)) > tolerance) return null;
  const first = line.position(a);
  const second = line.position(b);
  const start = Math.max(0, Math.min(first, second));
  const end = Math.min(line.length, Math.max(first, second));
  return end - start > EPS ? [start, end] : null;
}

function uncovered(length, intervals, tolerance) {
  const gaps = [];
  let cursor = 0;
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    if (start - cursor > tolerance) gaps.push([cursor, start]);
    cursor = Math.max(end, cursor);
  }
  if (length - cursor > tolerance) gaps.push([cursor, length]);
  return gaps;
}

function symmetryAt(boundary, vertices, tilt) {
  const project = rotation(-tilt);
  const [left, top, right, bottom] = bounds(vertices.map(project));
  const axis = (left + right) / 2;
  const outline = boundary.map(edge => edge.map(project));
  const mirror = ([x, y]) => [2 * axis - x, y];
  const symmetric = outline.every(edge => {
    const reflected = segment(edge.map(mirror));
    const coverage = outline.map(other => coveringInterval(reflected, other, JOIN_TOLERANCE)).filter(Boolean);
    return uncovered(reflected.length, coverage, JOIN_TOLERANCE).length === 0;
  });
  if (symmetric) {
    return { axis, axisLine: [[axis, top - 24], [axis, bottom + 24]].map(rotation(tilt)) };
  }
}

function findSymmetry(boundary, vertices) {
  const vertical = symmetryAt(boundary, vertices, 0);
  if (vertical) return vertical;

  // Reflected edges have opposite slopes in the figure's own reference frame.
  const headings = boundary.map(heading);
  const candidates = new Set();
  for (const [i, first] of headings.entries()) {
    for (let j = i; j < headings.length; j++) {
      const mean = (first + headings[j]) / 2;
      const tilt = mean - Math.round(mean / 90) * 90;
      if (Math.abs(tilt) <= MAX_AXIS_TILT + EPS) candidates.add(tilt);
    }
  }
  // Slightly imperfect joins can move the best axis away from any exact edge pair.
  for (let tilt = -MAX_AXIS_TILT; tilt <= MAX_AXIS_TILT; tilt += .25) candidates.add(tilt);
  for (const tilt of [...candidates].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const result = tilt !== 0 && symmetryAt(boundary, vertices, tilt);
    if (result) return result;
  }
}

export function inspectFigure(pieces, positions, angles = pieces.map(() => 0)) {
  if (!validAngles(angles, pieces.length)) return { error: 'Rotazione non valida.' };
  const oriented = pieces.map((piece, i) => rotatePiece(piece, angles[i]));
  if (!Array.isArray(positions) || positions.length !== pieces.length ||
      oriented.some((piece, i) => !Array.isArray(positions[i]) || positions[i].length !== 2 ||
        !positions[i].every(value => Number.isFinite(value) && value >= 0 && value <= TABLE.width) ||
        !fits(piece, positions[i]))) return { error: 'Porta tutti i pezzi sul tavolo.' };

  const polygons = oriented.map((piece, i) => counterclockwise(translate(piece, positions[i])));
  if (polygons.some((polygon, i) => polygons.slice(i + 1).some(other => overlaps(polygon, other, JOIN_TOLERANCE)))) {
    return { error: 'Sposta i pezzi che si sovrappongono.' };
  }

  const sides = polygons.map(edges);
  const connections = polygons.map(() => new Set());
  const boundary = sides.flatMap((list, i) => list.flatMap(edge => {
    const line = segment(edge);
    const shared = [];
    for (const [j, others] of sides.entries()) {
      if (i === j) continue;
      for (const side of others) {
        const [a, b] = side;
        if (line.position(b) >= line.position(a)) continue;
        const interval = coveringInterval(line, side, JOIN_TOLERANCE);
        if (!interval || interval[1] - interval[0] <= JOIN_TOLERANCE * 2) continue;
        shared.push(interval);
        connections[i].add(j);
        connections[j].add(i);
      }
    }
    return uncovered(line.length, shared, JOIN_TOLERANCE).map(([from, to]) => [line.point(from), line.point(to)]);
  }));
  const connected = new Set([0]);
  for (const index of connected) for (const other of connections[index]) connected.add(other);
  if (connected.size !== pieces.length) return { error: 'Unisci tutti i pezzi lungo un bordo.' };

  return findSymmetry(boundary, polygons.flat()) ?? { error: 'La figura non è ancora speculare.' };
}

function heading([[x, y], [u, v]]) {
  return Math.atan2(v - y, u - x) * 180 / Math.PI;
}

function closestEdgePoint(point, edge) {
  const line = segment(edge);
  return line.point(Math.max(0, Math.min(line.length, line.position(point))));
}

function sharedLength(a, b) {
  let length = 0;
  for (const edge of edges(a)) {
    const line = segment(edge);
    for (const side of edges(b)) {
      const interval = coveringInterval(line, side, EPS);
      if (interval) length += interval[1] - interval[0];
    }
  }
  return length;
}

export function alignAngle(shape, angle) {
  const sides = edges(shape).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= 24);
  const adjustments = sides.map(heading).map(value => Math.round(value / 90) * 90 - value);
  const delta = adjustments.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0;
  return normalizeAngle(angle + (Math.abs(delta) <= 3 ? delta : 0));
}

// Snap only to nearby physical edges. Neither the original figure nor its solution is used.
export function snapPose(piece, angle, position, neighbours, radius) {
  const initial = rotatePiece(piece, angle);
  const motions = new Map([[angle.toFixed(5), angle]]);
  const directions = edges(initial).map(heading);
  const axesAngle = alignAngle(initial, angle);
  motions.set(axesAngle.toFixed(5), axesAngle);
  const nearby = neighbours.filter(other => {
    const [a, b, c, d] = bounds(other);
    const [x, y, u, v] = bounds(translate(initial, position));
    const buffer = radius + 12;
    return a - u <= buffer && x - c <= buffer && b - v <= buffer && y - d <= buffer;
  });
  const neighbourEdges = nearby.flatMap(edges);
  for (const edge of neighbourEdges) {
    const target = heading(edge);
    for (const direction of directions) {
      const delta = angleDelta(direction, target + 180);
      if (Math.abs(delta) > 5) continue;
      const next = normalizeAngle(angle + delta);
      motions.set(next.toFixed(5), next);
    }
  }
  let best;
  for (const newAngle of motions.values()) {
    const shape = rotatePiece(piece, newAngle);
    const origin = centeredPosition(initial, shape, position);
    const moving = translate(shape, origin);
    const candidates = new Map();
    function offer([x, y], [u, v]) {
      const distance = Math.hypot(x - u, y - v);
      if (distance > radius + EPS) return;
      const at = [origin[0] + u - x, origin[1] + v - y];
      candidates.set(at.map(value => value.toFixed(5)).join(','), { at, distance });
    }
    for (const other of nearby) {
      for (const point of moving) for (const edge of edges(other)) offer(point, closestEdgePoint(point, edge));
      for (const point of other) for (const edge of edges(moving)) offer(closestEdgePoint(point, edge), point);
    }
    for (const { at, distance } of candidates.values()) {
      if (!fits(shape, at)) continue;
      const moved = translate(shape, at);
      const length = nearby.reduce((total, other) => total + sharedLength(moved, other), 0);
      if (length <= EPS || nearby.some(other => overlaps(moved, other))) continue;
      const effort = distance + Math.abs(angleDelta(angle, newAngle));
      if (!best || length > best.length + EPS || (Math.abs(length - best.length) <= EPS && effort < best.effort)) {
        best = { angle: newAngle, position: at, length, effort };
      }
    }
  }
  const aligned = centeredPosition(initial, rotatePiece(piece, axesAngle), position);
  return best ?? (fits(rotatePiece(piece, axesAngle), aligned)
    ? { angle: axesAngle, position: aligned } : { angle, position });
}

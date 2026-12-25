/**
 * @fileoverview Geometry behind the course to a planet: the star map's
 * projection and the arrow that says which way to turn.
 *
 * @module course
 */

/** The map looks down on the system at an angle, so depth is shortened. */
const TILT = 0.6;

/** Part of the system the map shows, in world units. */
const LEFT = -3300;
const TOP = -1500;
export const MAP_WIDTH = 6600;
export const MAP_HEIGHT = 5000;

/** Within this angle of the nose, the ship counts as pointing at its course. */
const ALIGNED = Math.cos((8 * Math.PI) / 180);

/** Where a world position falls on the map, as fractions of its size. */
export function mapPoint(x: number, y: number, z: number): { left: number; top: number } {
  return { left: (x - LEFT) / MAP_WIDTH, top: (z * TILT - y - TOP) / MAP_HEIGHT };
}

/** Ellipse of an orbit around the sun, in the map's own units. */
export function mapOrbit(radius: number): { cx: number; cy: number; rx: number; ry: number } {
  return { cx: -LEFT, cy: -TOP, rx: radius, ry: radius * TILT };
}

/** Clockwise turn from "up" that shows a heading on the map (rad). */
export function mapHeading(forwardX: number, forwardZ: number): number {
  return Math.atan2(forwardX, -forwardZ * TILT);
}

/**
 * Clockwise angle from "up" to turn towards a target given in camera space
 * (right, up, back), or null when the ship already points at it.
 */
export function turnArrow(right: number, up: number, back: number): number | null {
  const length = Math.hypot(right, up, back);
  if (length === 0 || -back / length >= ALIGNED) return null;
  return Math.atan2(right, up);
}

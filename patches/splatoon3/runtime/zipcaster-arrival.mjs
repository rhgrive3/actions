// The attachment point owns the landing burst. The body is kept off the
// terrain by the same stand-off everywhere the arrival pose is reconstructed.
export function zipcasterWallContact(normal) {
  return !!normal && Math.abs(normal.y) <= .5;
}

export function zipcasterArrivalPosition(target, normal, out) {
  out.copy(target);
  if (zipcasterWallContact(normal)) out.addScaledVector(normal, .42);
  return out;
}

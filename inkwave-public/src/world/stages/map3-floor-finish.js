// Paint-compatible top-face finishes for the two authored MAP3 stages.
// Negative IDs below -1 are reserved in the face-flags field. They are not
// texture atlas indices; -1 still means no finish, >=0 selects a wall mural.
const finishes = Object.freeze({
  continuous: -2, marketPavers: -3, marketTimber: -4, boarding: -5, freight: -6,
});
export function map3FloorFinish(name) {
  if (!Object.hasOwn(finishes, name)) throw new Error('Unknown MAP3 floor finish: ' + name);
  return { mural: [{ n: [0, 1, 0], id: finishes[name] }] };
}

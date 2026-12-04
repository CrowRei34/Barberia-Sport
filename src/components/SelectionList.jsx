// The exact fragrances chosen for a build-your-own decant box, shown wherever
// the order line appears (cart, checkout summary, confirmation, order history,
// admin order detail). Class names deliberately avoid adblock-sensitive words.
export default function SelectionList({ selections, className = '' }) {
  if (!Array.isArray(selections) || selections.length === 0) return null;
  return (
    <ul className={`pick-list ${className}`}>
      {selections.map((s, i) => <li key={i}>{s.name}</li>)}
    </ul>
  );
}

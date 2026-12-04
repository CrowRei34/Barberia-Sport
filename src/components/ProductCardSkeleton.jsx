// Card-shaped shimmer placeholder shown while product data loads, so grids
// reserve their space instead of flashing empty.
export default function ProductCardSkeleton() {
  return (
    <div className="product-card product-card-skeleton" aria-hidden="true">
      <div className="product-card-art skeleton-block skeleton-art" />
      <div className="product-card-body">
        <div className="skeleton-line skeleton-title" />
        <div className="skeleton-line skeleton-w80" />
        <div className="skeleton-line skeleton-w30" />
      </div>
    </div>
  );
}

export function SkeletonGrid({ count = 3, className = 'grid-3' }) {
  return (
    <div className={`product-grid ${className}`}>
      {Array.from({ length: count }).map((_, i) => <ProductCardSkeleton key={i} />)}
    </div>
  );
}

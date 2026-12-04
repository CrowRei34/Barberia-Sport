const GENERIC_FALLBACK_IMAGE = '/assets/product-placeholder.webp';
const BOX_IMAGE = '/assets/decant-box.webp';

export default function ProductImage({ product, className = '', preferDecant = false }) {
  // Para cajas, forzamos la nueva imagen ALTAGAMA. Para productos individuales,
  // intentamos cargar la imagen de decant si aplica, si no la normal, si no el fallback.
  const targetSrc = product.is_box
    ? BOX_IMAGE
    : (preferDecant && product.decant_image_url) || product.image_url || GENERIC_FALLBACK_IMAGE;
  
  return (
    <img
      src={targetSrc}
      alt={product.name}
      className={`product-photo ${className}`}
      loading="lazy"
      onError={(e) => {
        e.target.onerror = null; // Evita el bucle
        e.target.src = GENERIC_FALLBACK_IMAGE; // Aplica el candado visual
      }}
    />
  );
}

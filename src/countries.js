// Standardized country list for the checkout dropdown. Stored/submitted as an
// ISO 3166-1 alpha-2 code; labels are localized. Ordered with the store's core
// markets first, then alphabetical.
export const COUNTRIES = [
  { code: 'US', en: 'United States', es: 'Estados Unidos' },
  { code: 'CA', en: 'Canada', es: 'Canadá' },
  { code: 'MX', en: 'Mexico', es: 'México' },
  { code: 'DO', en: 'Dominican Republic', es: 'República Dominicana' },
  { code: 'AR', en: 'Argentina', es: 'Argentina' },
  { code: 'AU', en: 'Australia', es: 'Australia' },
  { code: 'BR', en: 'Brazil', es: 'Brasil' },
  { code: 'CL', en: 'Chile', es: 'Chile' },
  { code: 'CO', en: 'Colombia', es: 'Colombia' },
  { code: 'FR', en: 'France', es: 'Francia' },
  { code: 'DE', en: 'Germany', es: 'Alemania' },
  { code: 'IT', en: 'Italy', es: 'Italia' },
  { code: 'JP', en: 'Japan', es: 'Japón' },
  { code: 'NL', en: 'Netherlands', es: 'Países Bajos' },
  { code: 'PE', en: 'Peru', es: 'Perú' },
  { code: 'PR', en: 'Puerto Rico', es: 'Puerto Rico' },
  { code: 'ES', en: 'Spain', es: 'España' },
  { code: 'GB', en: 'United Kingdom', es: 'Reino Unido' },
];

const CODES = new Set(COUNTRIES.map((c) => c.code));
export const isCountryCode = (v) => CODES.has(String(v || '').toUpperCase());
export const countryLabel = (code, lang) => {
  const c = COUNTRIES.find((x) => x.code === code);
  return c ? c[lang] || c.en : code;
};

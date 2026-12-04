import { Link, NavLink } from 'react-router-dom';
import { useStore } from '../store.jsx';
import { ROUTES } from '../routes.js';

export default function Header({ t }) {
  const { lang, setLang, cartCount } = useStore();
  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="header-brand">
          <span className="mark-crop"><img src="/assets/simplifiedLogo.webp" alt="" /></span>
          <span className="header-wordmark">{t.brand}</span>
        </Link>
        <nav className="header-nav">
          <NavLink to={ROUTES.shop} end>{t.nav.shop}</NavLink>
          <NavLink to={ROUTES.boxes}>{t.nav.boxes}</NavLink>
          <NavLink to={ROUTES.decants}>{t.nav.decants}</NavLink>
        </nav>
        <div className="header-actions">
          <button
            className="lang-toggle"
            onClick={() => setLang(lang === 'en' ? 'es' : 'en')}
            aria-label={lang === 'en' ? 'Cambiar a español' : 'Switch to English'}
          >
            {lang === 'en' ? 'ES' : 'EN'}
          </button>
          <NavLink to={ROUTES.account} className="header-icon-link">{t.nav.account}</NavLink>
          <NavLink to={ROUTES.cart} className="header-icon-link header-cart">
            {t.nav.cart}
            {cartCount > 0 && <span className="cart-badge">{cartCount}</span>}
          </NavLink>
        </div>
      </div>
    </header>
  );
}

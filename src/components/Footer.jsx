import { Link } from 'react-router-dom';
import { ROUTES, formatUrl } from '../routes.js';


export default function Footer({ t }) {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <img src="/assets/ReverseVersion.png" alt="Barbería Chicago Sport" className="footer-logo" />
          <p className="footer-tagline">{t.tagline}</p>
        </div>
        <div className="footer-col">
          <h4>{t.footer.shopTitle}</h4>
          {/* Their Spanish routes, without the affordable listing — that
              category was removed from the storefront on request. */}
          <Link to={formatUrl('')}>{t.shop.formats.all}</Link>
          <Link to={formatUrl('boxes')}>{t.shop.formats.boxes}</Link>
          <Link to={formatUrl('decants')}>{t.shop.formats.decants}</Link>
          <Link to={formatUrl('luxury')}>{t.shop.formats.luxury}</Link>
          <Link to={ROUTES.account}>{t.nav.account}</Link>
        </div>
        <div className="footer-col">
          <h4>{t.footer.helpTitle}</h4>
          <Link to="/legal/contact">{t.footer.contact}</Link>
          <Link to="/legal/shipping">{t.footer.shippingPolicy}</Link>
          <Link to="/legal/returns">{t.footer.returnPolicy}</Link>
        </div>
        <div className="footer-col">
          <h4>{t.footer.legalTitle}</h4>
          <Link to="/legal/privacy">{t.footer.privacy}</Link>
          <Link to="/legal/terms">{t.footer.terms}</Link>
        </div>
      </div>
      <div className="footer-disclaimer">
        <h5>{t.footer.disclaimerTitle}</h5>
        <p>{t.footer.disclaimer}</p>
      </div>
      <div className="footer-bottom">{t.footer.copyright(new Date().getFullYear())}</div>
    </footer>
  );
}

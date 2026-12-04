import { useParams, Navigate } from 'react-router-dom';

const PAGES = { contact: 'contact', shipping: 'shipping', returns: 'returns', privacy: 'privacy', terms: 'terms' };

export default function Legal({ t }) {
  const { page } = useParams();
  const key = PAGES[page];
  if (!key) return <Navigate to="/" replace />;
  const content = t.legal[key];
  return (
    <div className="page legal-page">
      <h1 className="page-title">{content.title}</h1>
      {content.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
    </div>
  );
}

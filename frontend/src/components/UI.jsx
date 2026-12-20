import { Link } from 'react-router-dom'

export function Brand({ light = false, to = '/' }) {
  return <Link className={`brand ${light ? 'brand-light' : ''}`} to={to} aria-label="Secret Santa, Sorted home"><span className="brand-mark">✳</span><span>Secret Santa<span className="brand-comma">,</span> <em>Sorted</em></span></Link>
}

export function Button({ children, variant = 'primary', className = '', ...props }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>
}

export function Field({ label, hint, error, ...props }) {
  return <label className="field"><span>{label}</span><input {...props} />{hint && <small>{hint}</small>}{error && <small className="field-error">{error}</small>}</label>
}

export function Notice({ tone = 'error', children }) {
  return <div className={`notice notice-${tone}`} role="status">{children}</div>
}

export function PageTitle({ eyebrow, title, detail }) {
  return <div className="page-title">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{detail && <p>{detail}</p>}</div>
}


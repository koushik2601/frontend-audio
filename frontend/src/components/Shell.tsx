import { useState } from 'react'
import { Activity, History, Menu, Radio, X } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import type { BackendStatus } from '../types'

export function Shell({ status, modelLoaded }: { status: BackendStatus; modelLoaded: boolean }) {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const homeAnchor = (id: string) => location.pathname === '/' ? `#${id}` : `/#${id}`
  return <div className="site-shell">
    <header className="site-nav">
      <Link to="/" className="site-brand" aria-label="A.U.D.I.O home"><span className="site-brand-mark"><Activity size={19} /></span><span><b>A.U.D.I.O</b><small>VOICE AUTHENTICITY</small></span></Link>
      <button className="site-menu-toggle" aria-label={open ? 'Close navigation' : 'Open navigation'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X size={20} /> : <Menu size={20} />}</button>
      <nav className={open ? 'site-links open' : 'site-links'} aria-label="Main navigation">
        <Link to="/" onClick={() => setOpen(false)}>Home</Link><a href={homeAnchor('features')} onClick={() => setOpen(false)}>Features</a><a href={homeAnchor('how-it-works')} onClick={() => setOpen(false)}>How it works</a><a href={homeAnchor('about')} onClick={() => setOpen(false)}>About</a><NavLink to="/live" onClick={() => setOpen(false)} className={({ isActive }) => isActive ? 'nav-tool active' : 'nav-tool'}><Radio size={15} /> Live detection</NavLink><NavLink to="/history" onClick={() => setOpen(false)} className={({ isActive }) => isActive ? 'nav-tool active' : 'nav-tool'}><History size={15} /> History</NavLink><NavLink to="/analysis" onClick={() => setOpen(false)} className="nav-analyze">Analyze audio</NavLink>
      </nav>
    </header>
    <Outlet context={{ status, modelLoaded }} />
    <footer className="site-footer"><Link to="/" className="site-footer-brand"><Activity size={16} /> A.U.D.I.O</Link><span>Experimental model estimates · Human review required</span><a href={homeAnchor('privacy')}>Privacy & limitations</a></footer>
  </div>
}

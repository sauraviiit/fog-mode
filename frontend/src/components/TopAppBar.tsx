import logoImg from "../assets/logo.png";

export function TopAppBar() {
  return (
    <header className="mobile-top-bar">
      <div className="app-brand-wrap">
        <img src={logoImg} alt="Fog Mode App Logo" className="app-logo-img" />
        <span className="app-brand-title">FOG MODE</span>
      </div>
    </header>
  );
}

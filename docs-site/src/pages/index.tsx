import React, { useEffect, useState, useRef } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';

export default function Home(): React.JSX.Element {
  const { siteConfig } = useDocusaurusContext();

  // Animated counter for the big number
  const [count, setCount] = useState(0);
  const [visible, setVisible] = useState(false);
  const counterRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !visible) {
          setVisible(true);
        }
      },
      { threshold: 0.3 }
    );
    if (counterRef.current) observer.observe(counterRef.current);
    return () => { if (counterRef.current) observer.unobserve(counterRef.current); };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const target = 2449;
    const duration = 1500;
    const steps = 60;
    const increment = target / steps;
    let current = 0;
    const timer = setInterval(() => {
      current += increment;
      if (current >= target) {
        setCount(target);
        clearInterval(timer);
      } else {
        setCount(Math.floor(current));
      }
    }, duration / steps);
    return () => clearInterval(timer);
  }, [visible]);

  return (
    <Layout
      title={siteConfig.title}
      description="Static API security scanner — find undocumented API routes before they reach production. 7 frameworks, 338 tests, MIT licensed."
    >
      <div style={{ backgroundColor: '#0F172A' }}>
        {/* HERO SECTION */}
        <div className="heroSection">
          <div className="heroBadge">v1.0.5 — 98.2% false-positive reduction, 7 frameworks, --allowlist, --reverse, --coverage</div>
          <h1 className="heroTitle">
            Find shadow API routes<br />before they reach production.
          </h1>
          <p className="heroSubtitle">
            shadowaudit scans your source code statically — no agents, no traffic mirrors, no $70K contracts.<br />
            <strong style={{ color: '#38BDF8' }}>7 frameworks</strong> · <strong style={{ color: '#38BDF8' }}>366 tests</strong> · <strong style={{ color: '#38BDF8' }}>98.2% false-positive reduction</strong> · <strong style={{ color: '#38BDF8' }}>MIT licensed</strong>
          </p>
          <div className="heroButtons">
            <Link className="heroButtonPrimary" to="/docs/intro">
              Get Started →
            </Link>
            <Link
              className="heroButtonSecondary"
              to="https://gitlab.com/theredhacker0345/shadowaudit"
            >
              ★ Star on GitHub
            </Link>
          </div>

          {/* Socket trust badges — clickable */}
          <a href="https://socket.dev/npm/package/shadowaudit" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
            <div className="socketBadges">
              <span className="socketBadge">✓ Vulnerability 100/100</span>
              <span className="socketBadge">✓ Quality 100/100</span>
              <span className="socketBadge">✓ License 100/100</span>
            </div>
          </a>
          <div style={{ textAlign: 'center', marginBottom: '40px', fontSize: '11px', color: '#475569' }}>Audited by Socket.dev</div>

          {/* Terminal block — window with header dots + guaranteed black bg */}
          <div className="terminalBlock">
            {/* Terminal window header */}
            <div className="terminalHeader">
              <div className="terminalDot terminalDotRed"></div>
              <div className="terminalDot terminalDotYellow"></div>
              <div className="terminalDot terminalDotGreen"></div>
              <span className="terminalTitle">bash — shadowaudit</span>
            </div>
            {/* Terminal content — pre tag with !important CSS override */}
            <pre>
<span style={{ color: '#4ADE80' }}>$ npm install -g shadowaudit</span>{'\n'}
<span style={{ color: '#4ADE80' }}>$ shadowaudit --spec openapi.json --dir ./src</span>{'\n'}
{'\n'}
<span style={{ color: '#F8FAFC' }}>  shadowaudit v1.0.5 — Shadow API Scanner</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  Route              Severity    Auth</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  GET /api/test      </span><span style={{ color: '#EF4444' }}>CRITICAL</span><span style={{ color: '#F8FAFC' }}>    None detected</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  POST /debug        </span><span style={{ color: '#F59E0B' }}>HIGH</span><span style={{ color: '#F8FAFC' }}>        JWT present</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
{'\n'}
  <span style={{ color: '#EF4444' }}>✖ 1 CRITICAL finding. Pipeline blocked.</span><span className="terminalCursor"></span>
            </pre>
          </div>
        </div>

        {/* PROBLEM SECTION */}
        <div className="problemSection">
          <h2 className="problemHeader">The Shadow API Problem</h2>
          <div className="problemGrid">
            <div className="problemCard">
              <h3 className="problemCardTitle">Shadow APIs Are Invisible to Runtime Scanners</h3>
              <p className="problemCardBody">
                Tools like Salt Security and Treblle only detect shadow APIs after they receive live traffic. By then, the endpoint is already in production.
              </p>
            </div>
            <div className="problemCard">
              <h3 className="problemCardTitle">Developers Ship Test Routes and Forget Them</h3>
              <p className="problemCardBody">
                A quick <code style={{ background: '#334155', color: '#FCA5A5', padding: '2px 6px', borderRadius: '4px', fontSize: '12px' }}>app.get('/api/test')</code> with no auth middleware. Committed Friday, forgotten Monday. Exposed forever — until shadowaudit catches it on the next PR.
              </p>
            </div>
            <div className="problemCard">
              <h3 className="problemCardTitle">Enterprise Scanners Cost $70K/Year</h3>
              <p className="problemCardBody">
                shadowaudit is free, open-source, and runs inside your repo. No agents to deploy. No contracts to sign.
              </p>
            </div>
          </div>
        </div>

        {/* FEATURES SECTION */}
        <div className="featuresSection">
          <h2 className="featuresHeader">Built for CI/CD-native security</h2>
          <div className="featuresGrid">
            <div className="featureCard">
              <h3 className="featureTitle">7 Frameworks Supported</h3>
              <p className="featureBody">Express, FastAPI, Django, Flask, NestJS, Rails, Grape. Auto-detected from your project.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">OpenAPI Delta Comparison</h3>
              <p className="featureBody">Compares code routes to your spec. Flags anything undocumented.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">CRITICAL / HIGH Severity</h3>
              <p className="featureBody">Detects missing auth middleware. Fails CI on CRITICAL findings.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">SARIF + GitHub Action</h3>
              <p className="featureBody">Native GitHub Security tab integration + PR comment bot.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">--diff + --watch + Auto-spec</h3>
              <p className="featureBody">PR-only diff, dev-time watch mode, generate specs from code.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">Controller Inheritance Walking</h3>
              <p className="featureBody">Rails: walks Admin::BaseController → ApplicationController chain for auth detection. 25+ auth patterns.</p>
            </div>
            <div className="featureCard">
              <h3 className="featureTitle">--reverse + --coverage + --allowlist</h3>
              <p className="featureBody">Find dead spec entries, score spec completeness, suppress known public routes.</p>
            </div>
          </div>
        </div>

        {/* REAL WORLD SECTION — animated counter */}
        <div className="realWorldSection">
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <span className="realWorldBigNumber" ref={counterRef}>{count.toLocaleString()}</span>
            <div className="realWorldLabel">Routes Detected in GitLab (Rails + Grape)</div>
          </div>
          <p className="realWorldText">
            <strong style={{ color: '#38BDF8' }}>2,449 routes</strong> detected in GitLab (1,423 Rails + 1,017 Grape API).
            <strong style={{ color: '#38BDF8' }}> 766 routes</strong> in Mastodon with <strong style={{ color: '#4ADE80' }}>0 false positives</strong>.
            7 frameworks (Express, FastAPI, Django, Flask, NestJS, Rails, Grape), --diff mode for PRs, --watch mode for dev-time feedback, parallel scanning, controller inheritance walking, concern expansion, auto-spec generation.
          </p>
          <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link className="realWorldLink" to="/blog/v090-grape-scanner-gitlab-mastodon-audit">
              Read the v1.0.5 audit →
            </Link>
            <Link className="realWorldLink" to="/blog/ghost-cms-scan">
              Ghost CMS writeup →
            </Link>
          </div>
        </div>

        {/* FRAMEWORK BADGES */}
        <div className="installSection">
          <h2 className="installTitle">7 frameworks. 3 languages. 1 tool.</h2>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap', marginBottom: '40px' }}>
            {['Express.js', 'FastAPI', 'Django', 'Flask', 'NestJS', 'Rails', 'Grape'].map((fw) => (
              <span key={fw} style={{
                background: '#1E293B',
                border: '1px solid #334155',
                borderRadius: '20px',
                padding: '8px 20px',
                fontSize: '14px',
                color: '#94A3B8',
                fontWeight: 600,
                transition: 'all 0.3s ease',
              }}>
                {fw}
              </span>
            ))}
          </div>
          <div className="installCode">npm install -g shadowaudit</div>
          <div className="installSteps">
            <div className="installStep">
              <div className="installStepNumber">1</div>
              <div>Install globally</div>
            </div>
            <div className="installStep">
              <div className="installStepNumber">2</div>
              <div>Point at your spec and source</div>
            </div>
            <div className="installStep">
              <div className="installStepNumber">3</div>
              <div>Fail your CI pipeline on undocumented, unauthenticated routes</div>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}

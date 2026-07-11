import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';

export default function Home(): React.JSX.Element {
  const { siteConfig } = useDocusaurusContext();

  return (
    <Layout
      title={siteConfig.title}
      description="Static API security scanner — find undocumented API routes before they reach production."
    >
      <div style={{ backgroundColor: '#0F172A' }}>
        {/* HERO SECTION */}
        <div className="heroSection" style={{ paddingBottom: '60px' }}>
          <h1 className="heroTitle">
            Find shadow API routes before they reach production.
          </h1>
          <p className="heroSubtitle">
            shadowaudit scans your source code statically — no agents, no traffic mirrors, no $70K contracts.
          </p>
          <div className="heroButtons">
            <Link className="heroButtonPrimary" to="/docs/intro">
              Get Started →
            </Link>
            <Link
              className="heroButtonSecondary"
              to="https://github.com/darkmaster0345/shadow-Audit"
            >
              View on GitHub
            </Link>
          </div>

          {/* FIX 8: Socket trust badges — clickable to Socket.dev */}
          <a href="https://socket.dev/npm/package/shadowaudit" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '24px', marginBottom: '32px', flexWrap: 'wrap' }}>
              <span style={{ background: '#1E293B', border: '1px solid #22C55E', color: '#22C55E', borderRadius: '20px', padding: '4px 14px', fontSize: '13px', fontWeight: 600 }}>✓ Vulnerability 100/100</span>
              <span style={{ background: '#1E293B', border: '1px solid #22C55E', color: '#22C55E', borderRadius: '20px', padding: '4px 14px', fontSize: '13px', fontWeight: 600 }}>✓ Quality 100/100</span>
              <span style={{ background: '#1E293B', border: '1px solid #22C55E', color: '#22C55E', borderRadius: '20px', padding: '4px 14px', fontSize: '13px', fontWeight: 600 }}>✓ License 100/100</span>
            </div>
          </a>
          <div style={{ textAlign: 'center', marginBottom: '40px', fontSize: '11px', color: '#475569' }}>Audited by Socket.dev</div>

          {/* FIX 1: Terminal block — pre-formatted, colored */}
          <div className="terminalBlock">
            <pre style={{ fontFamily: 'monospace', fontSize: '13px', lineHeight: '1.6', color: '#F8FAFC', margin: 0 }}>
<span style={{ color: '#4ADE80' }}>$ npm install -g shadowaudit</span>{'\n'}
<span style={{ color: '#4ADE80' }}>$ shadowaudit --spec openapi.json --dir ./src</span>{'\n'}
{'\n'}
<span style={{ color: '#F8FAFC' }}>  shadowaudit v0.3.0 — Shadow API Scanner</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  Route              Severity    Auth</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  GET /api/test      </span><span style={{ color: '#EF4444' }}>CRITICAL</span><span style={{ color: '#F8FAFC' }}>    None detected</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  POST /debug        </span><span style={{ color: '#F59E0B' }}>HIGH</span><span style={{ color: '#F8FAFC' }}>        JWT present</span>{'\n'}
<span style={{ color: '#F8FAFC' }}>  ─────────────────────────────────────────</span>{'\n'}
{'\n'}
  <span style={{ color: '#EF4444' }}>✖ 1 CRITICAL finding. Pipeline blocked.</span>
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
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">Static AST Analysis</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Parses your code with Babel/Python AST. No runtime required.</p>
            </div>
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">OpenAPI Delta</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Compares code routes to your spec. Flags anything undocumented.</p>
            </div>
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">CRITICAL / HIGH Severity</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Detects missing auth middleware. Fails CI on CRITICAL findings.</p>
            </div>
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">SARIF Output</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Native GitHub Security tab integration via SARIF 2.1.0.</p>
            </div>
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">PR Comment Bot</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Posts a findings table directly on your pull request.</p>
            </div>
            <div className="featureCard" style={{ background: '#1E3A5F', border: '1px solid #334155', borderRadius: '8px', padding: '24px' }}>
              <h3 className="featureTitle">Express · FastAPI · Django</h3>
              <p className="featureBody" style={{ color: '#CBD5E1' }}>Framework auto-detection. More coming.</p>
            </div>
          </div>
        </div>

        {/* REAL WORLD SECTION — FIX 5: big number */}
        <div className="realWorldSection">
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <span style={{ fontSize: '96px', fontWeight: 900, color: '#DC2626', lineHeight: 1 }}>269</span>
            <div style={{ fontSize: '20px', color: '#94A3B8', marginTop: '8px', letterSpacing: '0.1em', textTransform: 'uppercase' }}>Shadow Routes Found in Ghost CMS</div>
          </div>
          <p className="realWorldText">
            After enabling v0.3.0's AST-based auth detection and object filtering, false positives dropped by 88%. shadowaudit is production-tested on real open-source codebases.
          </p>
          <Link className="realWorldLink" to="/blog/ghost-cms-scan">
            Read the full writeup →
          </Link>
        </div>

        {/* INSTALL SECTION — FIX 7: removed duplicate footer */}
        <div className="installSection">
          <h2 className="installTitle">One command. No configuration required.</h2>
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

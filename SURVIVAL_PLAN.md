# shadowaudit — 7-Day Survival Plan

## The Problem
3 months, 0 paying customers. $19/mo seat price = no urgency. Nobody wakes up wanting to buy a scanner. They wake up urgent about a critical vuln before a SOC2 audit.

## The Pivot
**Stop selling the seat. Sell the audit.**

- API security audits from consultancies: $5,000-$15,000
- Your tool finds the same bugs in 30 seconds
- You charge $99-$499 per audit = massive arbitrage
- The $19/mo Pro tier becomes the BACKEND (retention), not the frontend (acquisition)

---

## 3 Things to Do TODAY (in priority order)

### 1. Bug Bounty Arbitrage (money doesn't need a buyer)
Run shadowaudit against public bug bounty programs. Find real vulns. Submit through triage. Collect bounties.

- Average bounty: $500 (medium), $7,200 (critical)
- Programs with fast payouts: Amazon VRP, GitLab, PayPal, Shopify, GitHub
- You already have 9 filed disclosures as proof it works
- One medium finding = $500. One critical = $7,200.

**Target programs (public scopes with API surface):**
- HackerOne: search for programs with "API" in scope
- Bugcrowd: filter for "API" vulnerability types
- Company VRPs: Amazon, GitLab, PayPal, Shopify, GitHub, Meta, Google

### 2. Fiverr Gig — "OWASP API Security Audit" ($99-$299)
- Title: "I will run an OWASP API security audit on your codebase"
- Basic ($99): Run scan, deliver markdown report
- Premium ($299): Full audit + ABOM PDF + 30-min remediation call
- Fiverr handles payments → Payoneer → Pakistani bank (no Stripe needed)
- First sale within 24-72 hours realistic

### 3. Cold Email 50 YC Startups — "Found 3 criticals, #1 free, $499 for rest"
- Run shadowaudit on 50 YC W23/W24 startup APIs
- Email CTO/founder: proof of vuln #1 free, paywall #2 + #3 + remediation at $499
- 1-3 wins at $499 = $500-$1,500 this week

---

## 7-Day Execution Schedule

### Day 1 (TODAY)
- [ ] List Fiverr gig (1 hour)
- [ ] Submit to PitchGround + Dealify for LTD (hedge for week 3-4)
- [ ] DM 5 bug bounty hunters (Katie @InsiderPhD, Ben @NahamSec, Shafayat @iamshafayat)
- [ ] List on CybersecTools.com + 4 GitHub awesome-lists
- [ ] Join Bounty Hunters Discord (discord.com/invite/bugbounty)

### Day 2-3
- [ ] Run scanner against 30 bug bounty programs, submit findings
- [ ] Run scanner on 50 YC/Series A startup APIs
- [ ] Cold email 50 CTOs with "free vuln #1 + $499 for rest"

### Day 4
- [ ] Follow up on Fiverr orders
- [ ] Follow up on cold emails (2nd touch)
- [ ] Submit bug bounty findings from Day 2-3

### Day 5
- [ ] Target 15 SOC2-mid-audit companies (LinkedIn Vanta/Drata signals)
- [ ] Email them: "Your SOC2 API security evidence pack, $299"

### Day 6
- [ ] Follow up on ALL leads
- [ ] Convert warmest prospects

### Day 7
- [ ] Collect first payments (Suby crypto or Fiverr/Payoneer)
- [ ] Document what worked for week 2

---

## Realistic Week-1 Cash Target: $1,000-$3,000

| Source | Per-deal | Expected deals | Expected $ |
|--------|----------|----------------|------------|
| Bug bounties | $500-$7,200 | 1-2 | $500-$1,000 |
| Fiverr audits | $99-$299 | 2-4 | $200-$600 |
| Cold email audits | $499 | 1-3 | $499-$1,500 |
| SOC2 evidence packs | $299 | 0-1 | $0-$299 |
| **Total** | | | **$1,199-$3,399** |

---

## Cold Email Template (for YC startups)

Subject: Found 3 unauthenticated API routes in [company]

Hi [name],

I ran my API security scanner on [company]'s public API/docs. Found 3 routes with no auth middleware:

1. `DELETE /admin/users/:id` → OWASP API5 (BFLA) ← showing you this one free
2. `POST /api/internal/seed` → OWASP API5 (BFLA)
3. `GET /api/users/export` → OWASP API1 (BOLA)

Each maps to OWASP API Security Top 10 (2023). Full report + remediation plan: $499 one-time.

The tool is open-source (MIT): https://gitlab.com/theredhacker0345/shadowaudit
The audit is me running it on your codebase + delivering a professional PDF.

Crypto (USDC/BTC) or bank transfer — whatever works for you.

— Ubaid

---

## Fiverr Gig Description

**Title:** I will run an OWASP API security audit on your codebase with risk score

**Category:** Programming & Tech > Cybersecurity

**Basic ($99):**
- Run shadowaudit on your source code (Express, FastAPI, Django, Flask, NestJS, Rails, Spring Boot)
- Markdown report with OWASP API Top 10 mapping
- 0-100 risk score
- Delivered in 24 hours

**Standard ($199):**
- Everything in Basic
- ABOM PDF report (compliance-ready)
- SARIF output for GitHub Security tab
- .shadowauditignore setup
- Delivered in 24 hours

**Premium ($299):**
- Everything in Standard
- 30-min remediation call (Zoom/Google Meet)
- Custom GitHub Actions workflow setup
- 1 week of follow-up questions
- Delivered in 48 hours

**FAQ:**
Q: Do you need access to my codebase?
A: No. You send me the directory (or a zip), I scan it locally, I send you the report. Your code never touches any server.

Q: What frameworks do you support?
A: Express, FastAPI, Django, Flask, NestJS, Rails, Grape, Spring Boot. 8 frameworks total.

Q: Is this a real security audit?
A: It's a static analysis audit — I run an open-source scanner (shadowaudit, BSL-licensed — free for bug bounty work) that finds undocumented and unauthenticated API routes. It maps each finding to OWASP API Top 10 (2023). It's not a full penetration test, but it catches the #1 cause of API breaches (shadow routes).

---

## Bug Bounty Hunter DM List

1. Katie Paxton-Fear — @InsiderPhD — API hacking teacher at Semgrep
2. Ben Sadeghipour — @NahamSec — Caido advisor, runs bug bounty Discord
3. Shafayat Ahmed — @iamshafayat — writes API security/OAuth writeups
4. Parth Narula — scriptjacker — GraphQL IDOR specialist
5. Coffin — @lostsec_ — recon workflow YouTuber

DM template:
> Hi [name] — I built shadowaudit, an API security scanner (OWASP API Top 10 mapping, risk score, 8 frameworks). Free Pro-forever account, no strings. If it's useful on a target, great. If not, no worries. Want a link?

---

## Directory Listings (submit today)

1. CybersecTools.com — https://cybersectools.com (manually reviewed, Bug Bounty category)
2. awesome-bugbounty-tools — https://github.com/vavkamil/awesome-bugbounty-tools (open PR)
3. AnLoMinus/Bug-Bounty — https://github.com/AnLoMinus/Bug-Bounty (open PR)
4. djadmin/awesome-bug-bounty — https://github.com/djadmin/awesome-bug-bounty (open PR)
5. 0xh3xa/awesome-cyber-security-tools — https://github.com/0xh3xa/awesome-cyber-security-tools (open PR)

---

## The Brutal Bottom Line

Your $19/mo Pro tier is the BACKEND, not the frontend. Nobody buys a $19 scanner. They buy:
- A $99 audit on Fiverr
- A $499 audit from a cold email
- A $299 SOC2 evidence pack
- A $500-$7,200 bounty from a bug bounty program

The $19/mo Pro converts AFTER trust is built via these one-off wins. It's the retention mechanism, not the acquisition mechanism.

**Stop selling the seat. Sell the audit.**

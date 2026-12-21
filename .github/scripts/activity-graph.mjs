// Renders a contribution activity card (weekly totals for the last year) as SVG.
// Data comes from GitHub's GraphQL API, the same source as your profile calendar.
// No dependencies: runs on the Node.js that ships with GitHub's ubuntu runners.
//
// Usage: GITHUB_TOKEN=... GH_USER=name node activity-graph.mjs <out.svg>
//        node activity-graph.mjs <out.svg> --from-json weeks.json   (offline preview)

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const [out = "dist/activity.svg", flag, jsonPath] = process.argv.slice(2);

// Palette shared with the other cards in the README.
const C = {
  bg: "#09090B",
  title: "#FAFAFA",
  text: "#A1A1AA",
  muted: "#71717A",
  grid: "#27272A",
  teal: "#2DD4BF",
  emerald: "#10B981",
};

// Plot geometry for a 495 x 190 card (same size as the stats and streak cards).
const W = 495, H = 190, R = 12;
const X0 = 25, X1 = 470, Y0 = 62, Y1 = 146;
const FONT = "'Segoe UI', Ubuntu, 'Helvetica Neue', Sans-Serif";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function fetchCalendar(login, token) {
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { firstDay contributionDays { contributionCount } }
        }
      }
    }
  }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-activity-graph" },
    body: JSON.stringify({ query, variables: { login } }),
  });
  if (!res.ok) throw new Error(`GitHub API responded ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join("; "));
  const cal = body.data?.user?.contributionsCollection?.contributionCalendar;
  if (!cal) throw new Error(`No contribution calendar returned for "${login}"`);
  return {
    total: cal.totalContributions,
    weeks: cal.weeks.map((w) => ({
      start: w.firstDay,
      count: w.contributionDays.reduce((sum, d) => sum + d.contributionCount, 0),
    })),
  };
}

const f = (n) => Number(n.toFixed(2)).toString();

// Monotone cubic interpolation (Fritsch–Carlson, as in d3.curveMonotoneX):
// smooth, but never overshoots below zero or above a peak.
function monotonePath(pts) {
  const n = pts.length;
  if (n < 2) return `M${f(pts[0][0])},${f(pts[0][1])}`;
  const dx = [], m = [], t = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) t[i] = 0;
    else {
      const w1 = 2 * dx[i] + dx[i - 1], w2 = dx[i] + 2 * dx[i - 1];
      t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
    }
  }
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${f(pts[i][0] + h)},${f(pts[i][1] + h * t[i])},${f(pts[i + 1][0] - h)},${f(pts[i + 1][1] - h * t[i + 1])},${f(pts[i + 1][0])},${f(pts[i + 1][1])}`;
  }
  return d;
}

function render({ total, weeks }) {
  const counts = weeks.map((w) => w.count);
  const max = Math.max(1, ...counts);
  const step = (X1 - X0) / Math.max(1, weeks.length - 1);
  const x = (i) => X0 + i * step;
  const y = (v) => Y1 - (v / max) * (Y1 - Y0);
  const pts = counts.map((v, i) => [x(i), y(v)]);
  const line = monotonePath(pts);
  const area = `${line}L${f(X1)},${Y1}L${f(X0)},${Y1}Z`;

  // Month labels at the first week that starts in a new month, kept apart.
  const labels = [];
  let prevMonth = -1, lastX = -Infinity;
  weeks.forEach((w, i) => {
    const month = new Date(`${w.start}T00:00:00Z`).getUTCMonth();
    if (month !== prevMonth && i > 0) {
      const lx = x(i);
      if (lx - lastX >= 30 && lx > X0 + 8 && lx < X1 - 8) {
        labels.push(`<text x="${f(lx)}" y="171" text-anchor="middle" class="axis">${MONTHS[month]}</text>`);
        lastX = lx;
      }
    }
    prevMonth = month;
  });

  // Peak marker (busiest week).
  const peakIdx = counts.indexOf(Math.max(...counts));
  const peakVal = counts[peakIdx] ?? 0;
  const px = x(peakIdx), py = y(peakVal);
  const anchor = px < X0 + 24 ? "start" : px > X1 - 24 ? "end" : "middle";
  const peak = peakVal > 0
    ? `<g class="peak"><circle cx="${f(px)}" cy="${f(py)}" r="3.5" fill="${C.bg}" stroke="${C.title}" stroke-width="2"/>` +
      `<text x="${f(px)}" y="${f(py - 9)}" text-anchor="${anchor}" class="val">${peakVal}</text></g>`
    : "";

  const totalLabel = `${total.toLocaleString("en-US")} in the last year`;
  const empty = total === 0
    ? `<text x="${f((X0 + X1) / 2)}" y="${f((Y0 + Y1) / 2)}" text-anchor="middle" class="axis">No public contributions in the last year</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d">
<title id="t">Contribution activity</title>
<desc id="d">${total} contributions in the last year, totalled by week. Busiest week: ${peakVal}.</desc>
<style>
.header{font:600 18px ${FONT};fill:${C.title}}
.sub{font:400 12px ${FONT};fill:${C.text}}
.axis{font:400 11px ${FONT};fill:${C.muted}}
.val{font:600 11px ${FONT};fill:${C.title}}
@media (prefers-reduced-motion:no-preference){
.line{stroke-dasharray:1;stroke-dashoffset:1;animation:draw 1.6s cubic-bezier(.65,0,.35,1) .2s forwards}
.area{animation:fade .9s ease .9s both}
.peak{animation:fade .4s ease 1.6s both}
}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes fade{from{opacity:0}to{opacity:1}}
</style>
<defs>
<linearGradient id="stroke" gradientUnits="userSpaceOnUse" x1="${X0}" x2="${X1}" y1="0" y2="0"><stop offset="0" stop-color="${C.teal}"/><stop offset="1" stop-color="${C.emerald}"/></linearGradient>
<linearGradient id="fill" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${Y0}" y2="${Y1}"><stop offset="0" stop-color="${C.emerald}" stop-opacity=".38"/><stop offset="1" stop-color="${C.emerald}" stop-opacity="0"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" rx="${R}" fill="${C.bg}"/>
<text x="25" y="35" class="header">Contribution activity</text>
<text x="${X1}" y="35" text-anchor="end" class="sub">${totalLabel}</text>
<path d="M${X0},${f((Y0 + Y1) / 2)}H${X1}M${X0},${Y0}H${X1}" stroke="${C.grid}" stroke-width="1" stroke-dasharray="2 4"/>
<path d="M${X0},${Y1}H${X1}" stroke="${C.grid}" stroke-width="1"/>
<path class="area" d="${area}" fill="url(#fill)"/>
<path class="line" d="${line}" pathLength="1" fill="none" stroke="url(#stroke)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
${peak}
${labels.join("\n")}
${empty}
</svg>
`;
}

const data = flag === "--from-json"
  ? JSON.parse(readFileSync(jsonPath, "utf8"))
  : await fetchCalendar(
      process.env.GH_USER || process.env.GITHUB_REPOSITORY_OWNER,
      process.env.GITHUB_TOKEN ?? (() => { throw new Error("GITHUB_TOKEN is not set"); })(),
    );

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, render(data));
console.log(`Wrote ${out}: ${data.total} contributions across ${data.weeks.length} weeks`);

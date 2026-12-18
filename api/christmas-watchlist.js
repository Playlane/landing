// api/christmas-watchlist.js
// One-off Christmas watchlist email from Korede to everyone who has joined PlayLane:
// the Hosts, RSVP and Early Access tables. Each person gets it once, even if they're in several.
//
//   GET  /api/christmas-watchlist?key=…              → preview page: the email + how many people it will go to
//   GET  /api/christmas-watchlist?key=…&view=email   → just the email (shown with the name "Ada")
//   POST /api/christmas-watchlist?key=…&test=EMAIL   → sends ONE test copy to EMAIL
//   POST /api/christmas-watchlist?key=…              → sends to everyone (each person at most once,
//                                                       even if the button is pressed twice)
//
// Uses the same BROADCAST_KEY, AIRTABLE_PERSONAL_ACCESS_TOKEN and RESEND_API_KEY as the other emails.

const AIRTABLE_BASE_ID = "app3DdTXYXOPuzs0V";
const HOSTS_TABLE = "tblqrXUZZcZaStDZO"; // the "Hosts" table (Name, Email, ...)
const RSVP_TABLE = "RSVP";
const EARLY_ACCESS_TABLE = process.env.EARLY_ACCESS_TABLE || "Early Access";
const AIRTABLE_API = process.env.AIRTABLE_API_URL || "https://api.airtable.com";
const RESEND_API = process.env.RESEND_API_URL || "https://api.resend.com";

const FROM = "Korede at PlayLane <helloneighbour@playlane.co>";
const SUBJECT = "What are you watching this Christmas?";
const SEND_ID = "christmas-watchlist-2026-12"; // stops the same person getting this twice
const IMG = "https://playlane.co/images/email";
// Footer links. TERMS_URL is empty until there's a Terms of Use page; while empty, that link is hidden.
const TERMS_URL = "";
const PRIVACY_URL = "https://playlane.co/privacy.html";
const CONTACT_URL = "mailto:helloneighbour@playlane.co";
const SOCIALS = [
  ["Instagram", "https://instagram.com/joinplaylane", "social-instagram.png"],
  ["TikTok", "https://tiktok.com/@joinplaylane", "social-tiktok.png"],
  ["X", "https://x.com/joinplaylane", "social-x.png"],
];

function esc(t) {
  return String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function firstNameOf(name) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "there";
}

async function readTable(table, formula) {
  const rows = [];
  let offset = "";
  do {
    const url = `${AIRTABLE_API}/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(table)}?pageSize=100&fields%5B%5D=Email&fields%5B%5D=Name` +
      (formula ? "&filterByFormula=" + encodeURIComponent(formula) : "") +
      (offset ? "&offset=" + encodeURIComponent(offset) : "");
    const res = await fetch(url, { headers: { Authorization: `Bearer ${process.env.AIRTABLE_PERSONAL_ACCESS_TOKEN}` } });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Airtable (${table}) HTTP ${res.status}: ${JSON.stringify(data)}`);
    rows.push(...(data.records || []));
    offset = data.offset || "";
  } while (offset);
  return rows;
}

// Everyone in Hosts, RSVP and Early Access. One entry per email.
async function listHosts() {
  const people = new Map(); // lower-case email → { email, firstName }
  const tables = await Promise.all([readTable(HOSTS_TABLE), readTable(RSVP_TABLE), readTable(EARLY_ACCESS_TABLE)]);
  for (const r of tables.flat()) {
    const e = String((r.fields && r.fields.Email) || "").trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !people.has(e.toLowerCase())) {
      people.set(e.toLowerCase(), { email: e, firstName: firstNameOf(r.fields && r.fields.Name) });
    }
  }
  return [...people.values()];
}

// Resend batch send, 100 emails per request. Each chunk has a fixed idempotency key, so pressing
// "send" again within 24 hours doesn't email anyone twice.
async function sendAll(recipients, keyPrefix) {
  let sent = 0;
  for (let i = 0; i < recipients.length; i += 100) {
    const chunk = recipients.slice(i, i + 100);
    const res = await fetch(`${RESEND_API}/emails/batch`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `${keyPrefix}-${i / 100}`,
      },
      body: JSON.stringify(chunk.map(h => ({
        from: FROM, to: [h.email], subject: SUBJECT,
        html: emailHTML(esc(h.firstName)), text: emailText(h.firstName),
      }))),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 409) return { ok: true, already: true, sent };
    if (!res.ok) return { ok: false, sent, data };
    sent += chunk.length;
  }
  return { ok: true, sent };
}

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{margin:0;background:#f1ede2;font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#151412}
.top{max-width:640px;margin:0 auto;padding:20px 16px}
h1{font-size:22px;margin:0 0 6px}p{line-height:1.5;margin:8px 0}
.box{background:#fff;border:2px solid #151412;padding:16px;margin:14px 0}
input{font:inherit;padding:10px;border:2px solid #151412;width:100%;box-sizing:border-box;margin:6px 0 10px}
button{font:inherit;font-weight:700;padding:12px 16px;border:2px solid #151412;background:#fff69a;cursor:pointer;width:100%}
button.go{background:#151412;color:#fff69a}
.ok{background:#e4f6df}.bad{background:#fbe1dc}
iframe{display:block;width:100%;max-width:640px;margin:0 auto 40px;height:3600px;border:0;background:#fff}</style></head>
<body><div class="top">${body}</div></body></html>`;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const url = new URL(req.url, "https://playlane.co");
  const key = url.searchParams.get("key") || "";

  if (!process.env.BROADCAST_KEY) {
    return res.status(503).send(page("Not set up", "<h1>Not set up yet</h1><p>Add <b>BROADCAST_KEY</b> in Vercel → Settings → Environment Variables, then redeploy.</p>"));
  }
  if (key !== process.env.BROADCAST_KEY) {
    return res.status(403).send(page("Not allowed", "<h1>Not allowed</h1><p>This link needs the right key.</p>"));
  }
  if (url.searchParams.get("view") === "email") {
    return res.status(200).send(emailHTML("Ada"));
  }

  const k = encodeURIComponent(key);
  try {
    if (req.method === "POST") {
      const test = (url.searchParams.get("test") || "").trim();
      if (test) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(test)) return res.status(400).send(page("Check the email", `<h1>That email doesn't look right</h1><p><a href="?key=${k}">Back</a></p>`));
        const r = await sendAll([{ email: test, firstName: firstNameOf(url.searchParams.get("name")) }], `${SEND_ID}-test-${Date.now()}`);
        return res.status(r.ok ? 200 : 500).send(page("Test", `<div class="box ${r.ok ? "ok" : "bad"}"><h1>${r.ok ? "Test sent" : "Test failed"}</h1><p>${r.ok ? `Check ${esc(test)} (and Promotions/spam).` : esc(JSON.stringify(r.data))}</p></div><p><a href="?key=${k}">Back</a></p>`));
      }
      const hosts = await listHosts();
      if (!hosts.length) return res.status(200).send(page("No hosts", `<h1>Nobody on the lists yet</h1><p><a href="?key=${k}">Back</a></p>`));
      const r = await sendAll(hosts, SEND_ID);
      console.log(`[christmas] ${hosts.length} hosts: ${r.ok ? (r.already ? "already sent" : "sent") : "FAILED " + JSON.stringify(r.data)}`);
      if (r.already) return res.status(200).send(page("Already sent", `<div class="box ok"><h1>Already sent ✓</h1><p>This letter has already gone out, so nothing was sent again.</p></div>`));
      return res.status(r.ok ? 200 : 500).send(page("Sent", `<div class="box ${r.ok ? "ok" : "bad"}"><h1>${r.ok ? `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"} ✓` : "Sending failed"}</h1><p>${r.ok ? "Everyone on the list has been emailed. Pressing send again won’t email them twice." : `Sent to ${r.sent} before it stopped. ` + esc(JSON.stringify(r.data))}</p></div>`));
    }

    const hosts = await listHosts();
    return res.status(200).send(page("Christmas watchlist", `
<h1>“What are you watching this Christmas?”</h1>
<p>From <b>${esc(FROM)}</b> · Subject <b>${esc(SUBJECT)}</b></p>
<div class="box"><b>1. Send yourself a test</b>
<form method="post" action="?key=${k}" onsubmit="this.action='?key=${k}&test='+encodeURIComponent(this.t.value)+'&name='+encodeURIComponent(this.n.value)">
<input name="n" type="text" placeholder="First name for the greeting, e.g. Korede"><input name="t" type="email" placeholder="your@email.com" required><button type="submit">Send me a test</button></form></div>
<div class="box"><b>2. Send to everyone</b><p>This goes to <b>${hosts.length} ${hosts.length === 1 ? "person" : "people"}</b>: everyone in Hosts, RSVP and Early Access. Each person gets it once and is greeted by their first name.</p>
<form method="post" action="?key=${k}" onsubmit="return confirm('Send to ${hosts.length} people now?')"><button class="go" type="submit">Send to ${hosts.length} people</button></form></div>
<p>Preview:</p></div><iframe src="?key=${k}&view=email" title="Email preview"></iframe><div>`));
  } catch (err) {
    console.error("[christmas] error:", err);
    return res.status(500).send(page("Error", `<div class="box bad"><h1>Something went wrong</h1><p>${esc(err.message || err)}</p></div>`));
  }
}

// ─── The letter ──────────────────────────────────────────────────────────

const PARAGRAPHS = [
  "Have you ever gone back to watch a film, not necessarily because it was that brilliant, but because of the memories attached to it?",
  "I find it interesting how we associate certain films with certain people, places or particular moments in our lives.",
  "And sometimes, the film itself isn’t even the most memorable part of the experience.",
  "It’s the arguments about which film to watch. The person who keeps asking questions when we’re all watching the same thing. 😂 The food, the laughter and the conversations that continue long after the credits have rolled.",
  "I wonder why we don’t make more time for moments like these throughout the year.",
  "It’s one of the things that genuinely excites me about building PlayLane. Not just discovering incredible films, but having more reasons to see each other.",
  "More reasons to invite someone over, get out of the house, reconnect with old friends or meet entirely new people.",
  "Anyway, I thought it would be nice for us to do something together this Christmas.",
  "I’d love to put together a little watchlist made up of film recommendations from the people who’ve joined PlayLane.",
  "What are you planning to watch over Christmas? Is there a film you never get tired of watching, something you’ve recently enjoyed or perhaps a hidden gem you wish more people knew about?",
  "It doesn’t have to be a Christmas film, either. Anything you genuinely think is worth watching.",
];
const ASK = "Just reply to this email with one, two or even three film recommendations before Sunday evening.";
const AFTER = [
  "And if there’s a little story behind your choice, I’d love to hear it.",
  "I’ll spend some time over the weekend putting our recommendations together and share the watchlist with everyone on Monday.",
  "I’m quite excited to discover what everyone is into. Hopefully, we’ll all find something new to enjoy over the holidays.",
];

function emailText(firstName) {
  return [
    `Hey ${firstName},`,
    "",
    ...PARAGRAPHS.flatMap(p => [p, ""]),
    `${ASK} ${AFTER[0]}`,
    "",
    ...AFTER.slice(1).flatMap(p => [p, ""]),
    "Speak soon,",
    "",
    "Korede",
    "Founder, PlayLane",
    "",
    "—",
    "PLAYLANE · playlane.co",
    ...SOCIALS.map(([n, u]) => `${n}: ${u}`),
    ...(TERMS_URL ? [`Terms of Use: ${TERMS_URL}`] : []),
    `Privacy Policy: ${PRIVACY_URL}`,
    "Contact us: helloneighbour@playlane.co",
    "You’re receiving this because you joined PlayLane.",
  ].join("\n");
}

function emailHTML(firstName) {
  const PAPER = "#f5f5f3", INK = "#1c1a17", SOFT = "#3d3a33", Y = "#fff69a";
  const serif = "Georgia,'Times New Roman',serif";
  const hand = "'Homemade Apple',Georgia,serif";
  const p = t => `<p style="font-family:${serif};font-size:17px;line-height:1.65;color:${SOFT};margin:0 0 16px">${t}</p>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>What are you watching this Christmas?</title>
<link href="https://fonts.googleapis.com/css2?family=Homemade+Apple&display=swap" rel="stylesheet">
<style>
@media (max-width:600px){
 .shell{width:100%!important}
 .pad{padding-left:22px!important;padding-right:22px!important}
 .ask{font-size:20px!important}
}
</style></head>
<body style="margin:0;padding:0;background:#e7e7e3">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">I’d love your film recommendations for a little PlayLane Christmas watchlist.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e7e7e3"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" class="shell" width="620" cellpadding="0" cellspacing="0" style="width:620px;max-width:100%;background:${PAPER}">

<tr><td class="pad" style="padding:36px 44px 0">
 <img src="${IMG}/wordmark.png" width="150" height="22" alt="PLAYLANE" style="display:block;border:0;width:150px;height:22px">
</td></tr>

<tr><td class="pad" style="padding:34px 44px 0">
 <div style="font-family:${hand};font-size:20px;line-height:1.6;color:${INK};margin:0 0 20px">Hey ${firstName},</div>
 ${PARAGRAPHS.map(p).join("")}
</td></tr>

<tr><td class="pad" style="padding:6px 44px 22px">
 <div class="ask" style="font-family:${serif};font-style:italic;font-size:23px;line-height:1.45;color:${INK}"><span style="background:${Y};-webkit-box-decoration-break:clone;box-decoration-break:clone;padding:2px 6px">${ASK}</span></div>
</td></tr>

<tr><td class="pad" style="padding:0 44px 4px">
 ${AFTER.map(p).join("")}
</td></tr>

<tr><td class="pad" style="padding:4px 44px 40px">
 <p style="font-family:${serif};font-size:17px;line-height:1.6;color:${SOFT};margin:0 0 4px">Speak soon,</p>
 <img src="${IMG}/hosts/signature-korede.png" width="147" height="63" alt="Korede" style="display:block;border:0;width:147px;height:63px;margin:0 0 6px">
 <div style="font-family:${serif};font-size:16px;line-height:1.5;color:${INK}">Korede<br>Founder, PlayLane</div>
</td></tr>

<tr><td class="pad" align="center" style="border-top:1px solid #dadad4;padding:34px 44px 36px">
 <a href="https://playlane.co" target="_blank" style="text-decoration:none"><img src="${IMG}/wordmark.png" width="130" height="19" alt="PLAYLANE" style="display:block;border:0;width:130px;height:19px;margin:0 auto"></a>
 <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:18px auto 0"><tr>${SOCIALS.map(([n, u, icon]) =>
   `<td style="padding:0 7px"><a href="${u}" target="_blank" style="text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:bold;color:${INK}"><img src="${IMG}/${icon}" width="32" height="32" alt="${n}" style="display:block;border:0;width:32px;height:32px"></a></td>`).join("")}</tr></table>
 <div style="border-top:1px solid #dadad4;width:60px;margin:18px auto 0;font-size:0;line-height:0">&nbsp;</div>
 <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:#5f5c55;margin-top:14px">${[
   TERMS_URL && `<a href="${TERMS_URL}" target="_blank" style="color:#5f5c55;text-decoration:underline">Terms of Use</a>`,
   `<a href="${PRIVACY_URL}" target="_blank" style="color:#5f5c55;text-decoration:underline">Privacy Policy</a>`,
   `<a href="${CONTACT_URL}" style="color:#5f5c55;text-decoration:underline">Contact us</a>`,
 ].filter(Boolean).join(" &nbsp;·&nbsp; ")}</div>
 <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#8a867d;margin-top:10px">You’re receiving this because you joined PlayLane.</div>
</td></tr>

</table></td></tr></table></body></html>`;
}

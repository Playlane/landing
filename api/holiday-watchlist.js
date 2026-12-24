// api/holiday-watchlist.js
// One-off "Your 2026 Holiday Watchlist" email (the 12 community film picks) to everyone who has
// joined PlayLane: the Hosts, RSVP and Early Access tables. Each person gets it once.
//
//   GET  /api/holiday-watchlist?key=…              → preview page: the email + how many people it will go to
//   GET  /api/holiday-watchlist?key=…&view=email   → just the email
//   POST /api/holiday-watchlist?key=…&test=EMAIL   → sends ONE test copy to EMAIL
//   POST /api/holiday-watchlist?key=…              → sends to everyone (each person at most once,
//                                                     even if the button is pressed twice)
//
// Uses the same BROADCAST_KEY, AIRTABLE_PERSONAL_ACCESS_TOKEN and RESEND_API_KEY as the other emails.
// Posters live in /images/email/watchlist/, the editorial fonts in /fonts/.

const AIRTABLE_BASE_ID = "app3DdTXYXOPuzs0V";
const HOSTS_TABLE = "tblqrXUZZcZaStDZO"; // the "Hosts" table (Name, Email, ...)
const RSVP_TABLE = "RSVP";
const EARLY_ACCESS_TABLE = process.env.EARLY_ACCESS_TABLE || "Early Access";
const AIRTABLE_API = process.env.AIRTABLE_API_URL || "https://api.airtable.com";
const RESEND_API = process.env.RESEND_API_URL || "https://api.resend.com";

const FROM = "PlayLane <helloneighbour@playlane.co>";
const SUBJECT = "Your 2026 holiday watchlist is here";
const SEND_ID = "holiday-watchlist-2026-12"; // stops the same person getting this twice
const IMG = "https://playlane.co/images/email/watchlist";
const FONT = "https://playlane.co/fonts";
const UNSUB = "mailto:helloneighbour@playlane.co?subject=Unsubscribe";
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
      console.log(`[holiday-watchlist] ${hosts.length} hosts: ${r.ok ? (r.already ? "already sent" : "sent") : "FAILED " + JSON.stringify(r.data)}`);
      if (r.already) return res.status(200).send(page("Already sent", `<div class="box ok"><h1>Already sent ✓</h1><p>This letter has already gone out, so nothing was sent again.</p></div>`));
      return res.status(r.ok ? 200 : 500).send(page("Sent", `<div class="box ${r.ok ? "ok" : "bad"}"><h1>${r.ok ? `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"} ✓` : "Sending failed"}</h1><p>${r.ok ? "Everyone on the list has been emailed. Pressing send again won’t email them twice." : `Sent to ${r.sent} before it stopped. ` + esc(JSON.stringify(r.data))}</p></div>`));
    }

    const hosts = await listHosts();
    return res.status(200).send(page("Holiday watchlist", `
<h1>“Your 2026 Holiday Watchlist”</h1>
<p>From <b>${esc(FROM)}</b> · Subject <b>${esc(SUBJECT)}</b></p>
<div class="box"><b>1. Send yourself a test</b>
<form method="post" action="?key=${k}" onsubmit="this.action='?key=${k}&test='+encodeURIComponent(this.t.value)+'&name='+encodeURIComponent(this.n.value)">
<input name="n" type="text" placeholder="First name for the greeting, e.g. Korede"><input name="t" type="email" placeholder="your@email.com" required><button type="submit">Send me a test</button></form></div>
<div class="box"><b>2. Send to everyone</b><p>This goes to <b>${hosts.length} ${hosts.length === 1 ? "person" : "people"}</b>: everyone in Hosts, RSVP and Early Access. Each person gets it once and is greeted by their first name.</p>
<form method="post" action="?key=${k}" onsubmit="return confirm('Send to ${hosts.length} people now?')"><button class="go" type="submit">Send to ${hosts.length} people</button></form></div>
<p>Preview:</p></div><iframe src="?key=${k}&view=email" title="Email preview"></iframe><div>`));
  } catch (err) {
    console.error("[holiday-watchlist] error:", err);
    return res.status(500).send(page("Error", `<div class="box bad"><h1>Something went wrong</h1><p>${esc(err.message || err)}</p></div>`));
  }
}

// ─── The email (from the editorial concept) ──────────────────────────────

const FILMS = ["The Intouchables (2011)", "Wild Tales (2014)", "The Lunchbox (2013)", "Hunt for the Wilderpeople (2016)", "The Secret in Their Eyes (2009)", "Sing Street (2016)", "The Good, the Bad, the Weird (2008)", "The Peanut Butter Falcon (2019)", "The Hundred-Foot Journey (2014)", "One Cut of the Dead (2017)", "The Secret Life of Walter Mitty (2013)", "Christmas in Lagos (2024)"];

function emailText() {
  return [
    "YOUR 2026 HOLIDAY WATCHLIST",
    "",
    "A few days ago, I asked you to recommend some brilliant films to enjoy with loved ones over the holidays.",
    "",
    "So many of you wrote back with wonderful suggestions. Thank you for sharing a little of your love for cinema with us.",
    "",
    "We’ve brought together 12 of your recommendations. Think of this collection as a little Christmas gift from all of you to one another.",
    "",
    "Happy discovering!",
    "",
    ...FILMS.map((f, i) => `${i + 1}. ${f}`),
    "",
    "Twelve remarkable films. Different cultures, different stories, different emotions.",
    "Something to make you laugh, think, feel, dream and rediscover the joy of watching great cinema together this Christmas.",
    "",
    "The rule is simple. You don’t watch alone.",
    "Make a night of it. If you feel like sharing a photo or a little note from your evening, just reply.",
    "",
    "I hope you have a lovely Christmas, full of good films and even better company.",
    "Korede",
    "Founder of PlayLane",
    "",
    "playlane.co",
    "You’re receiving this because you joined PlayLane. To unsubscribe, reply with “Unsubscribe”.",
  ].join("\n");
}

function emailHTML() {
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<title>Your 2026 holiday watchlist is here | PlayLane</title>
<style>
@font-face{font-family:'PlayLane Editorial';src:url(${FONT}/playlane-editorial.ttf) format('truetype');font-style:normal;font-weight:400;font-display:swap}
@font-face{font-family:'PlayLane Editorial';src:url(${FONT}/playlane-editorial-italic.ttf) format('truetype');font-style:italic;font-weight:400;font-display:swap}
html,body{margin:0;padding:0;background:#000;color:#F7F4EB;}
body,table,td,p,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}
img{outline:none;border:0;text-decoration:none;-ms-interpolation-mode:bicubic;}
@media only screen and (max-width:550px){
  .outer{padding:0!important} .shell{width:100%!important}
  .pad{padding-left:22px!important;padding-right:22px!important}
  .masthead{padding-top:25px!important;padding-bottom:25px!important}
  .headline{font-size:32px!important;letter-spacing:-.6px!important;line-height:1.12!important}
  .deck{font-size:16px!important;line-height:1.55!important}
  .poster-cell{padding-bottom:22px!important}
  .rule{font-size:47px!important;letter-spacing:-1.8px!important}
  .close{font-size:25px!important}
}
@media only screen and (max-width:360px){
  .pad{padding-left:16px!important;padding-right:16px!important}
  .headline{font-size:29px!important}
  .rule{font-size:41px!important}
}
</style>
</head>
<body bgcolor="#000000" style="margin:0;padding:0;background:#000;color:#F7F4EB;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;mso-hide:all;">A collection of 12 films recommended by the PlayLane community.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#000000"><tr><td align="center" class="outer" style="padding:0 16px 25px;">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" class="shell" cellpadding="0" cellspacing="0" border="0" bgcolor="#000000" style="max-width:600px;width:100%;background:#000;">
<tr><td class="pad masthead" style="padding:34px 28px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid #777668;">
<tr><td align="left" style="padding:0 0 18px;"><img src="${IMG}/wordmark-yellow-pixel.png" alt="PLAYLANE" width="150" style="display:block;width:150px;height:auto;color:#FFF58A;font-weight:bold;"/></td>
<td align="right" valign="middle" style="font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:bold;letter-spacing:1.15px;color:#F7F4EB;padding:0 0 18px;white-space:nowrap;"></td></tr>
</table></td></tr>
<tr><td class="pad" style="padding:0 28px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFF58A" style="background:#FFF58A;color:#000;">
<tr><td align="left" style="padding:24px 23px 25px;">
<h1 class="headline" style="font-family:'PlayLane Editorial',Georgia,'Times New Roman',serif;font-weight:400;font-size:38px;letter-spacing:-.8px;line-height:1.12;margin:0;color:#000;">Your 2026 Holiday Watchlist</h1>
</td></tr></table>
</td></tr>
<tr><td class="pad deck" style="padding:23px 28px 31px;font-size:17px;line-height:1.62;color:#F7F4EB;">
<p style="margin:0 0 14px;max-width:460px;">A few days ago, I asked you to recommend some brilliant films to enjoy with loved ones over the holidays.</p>
<p style="margin:0 0 14px;max-width:460px;">So many of you wrote back with wonderful suggestions. Thank you for sharing a little of your love for cinema with us.</p>
<p style="margin:0 0 14px;max-width:460px;">We’ve brought together 12 of your recommendations. Think of this collection as a little Christmas gift from all of you to one another.</p>
<p style="margin:0;max-width:460px;">Happy discovering!</p>
</td></tr>
<tr><td class="pad" style="padding:0 28px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;">
<tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-intouchables-2011.jpg" alt="The Intouchables (2011) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/wild-tales-2014.jpg" alt="Wild Tales (2014) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr><tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-lunchbox-2013.jpg" alt="The Lunchbox (2013) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/hunt-for-the-wilderpeople-2016.jpg" alt="Hunt for the Wilderpeople (2016) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr><tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-secret-in-their-eyes-2009.jpg" alt="The Secret in Their Eyes (2009) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/sing-street-2016.jpg" alt="Sing Street (2016) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr><tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-good-the-bad-the-weird-2008.jpg" alt="The Good, the Bad, the Weird (2008) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-peanut-butter-falcon-2019.jpg" alt="The Peanut Butter Falcon (2019) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr><tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-hundred-foot-journey-2014.jpg" alt="The Hundred-Foot Journey (2014) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/one-cut-of-the-dead-2017.jpg" alt="One Cut of the Dead (2017) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr><tr><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/the-secret-life-of-walter-mitty-2013.jpg" alt="The Secret Life of Walter Mitty (2013) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td><td width="3%" style="width:3%;font-size:0;line-height:0;">&nbsp;</td><td width="48.5%" class="poster-cell" valign="middle" align="center" style="width:48.5%;padding:0 0 26px;">
<img src="${IMG}/christmas-in-lagos-2024.jpg" alt="Christmas in Lagos (2024) film cover" width="265" style="display:block;width:100%;max-width:265px;height:auto;aspect-ratio:2/3;object-fit:contain;object-position:center;background:#000;border:0;outline:none;margin:0 auto;" />
</td></tr>
</table>
</td></tr>
<tr><td class="pad" style="padding:13px 28px 38px;color:#F7F4EB;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #777668;"><tr><td style="padding:26px 0 0;">
<p style="font-family:'PlayLane Editorial',Georgia,'Times New Roman',serif;font-weight:400;font-size:29px;line-height:1.17;letter-spacing:-.55px;margin:0 0 17px;">Twelve remarkable films. Different cultures, different stories, different emotions.</p>
<p class="deck" style="font-size:17px;line-height:1.6;margin:0;max-width:475px;">Something to make you laugh, think, feel, dream and rediscover the joy of watching great cinema together this Christmas.</p>
</td></tr></table>
</td></tr>
<tr><td class="pad" style="padding:0 28px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFF58A" style="background:#FFF58A;color:#000;">
<tr><td align="left" style="padding:28px 24px 35px;">
<p style="font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:16px;line-height:1.2;letter-spacing:.25px;margin:0 0 19px;">The rule is simple.</p>
<p class="rule" style="font-family:'PlayLane Editorial',Georgia,'Times New Roman',serif;font-size:69px;font-weight:400;line-height:.98;letter-spacing:-2.5px;margin:0 0 20px;">You don’t<br><em style="font-weight:400;">watch alone.</em></p>
<p class="deck" style="font-size:16px;line-height:1.55;margin:0;max-width:430px;">Make a night of it. If you feel like sharing a photo or a little note from your evening, just reply.</p>
</td></tr></table>
</td></tr>
<tr><td class="pad" align="left" style="padding:32px 28px 30px;color:#F7F4EB;">
<p class="close" style="font-family:'PlayLane Editorial',Georgia,'Times New Roman',serif;font-style:italic;font-size:28px;line-height:1.27;letter-spacing:-.35px;margin:0 0 20px;">I hope you have a lovely Christmas, full of good films and even better company.</p>
<p style="font-size:14px;line-height:1.5;margin:0;">Korede</p>
<p style="font-size:14px;line-height:1.5;margin:0;">Founder of PlayLane</p>
</td></tr>
<tr><td class="pad" style="padding:0 28px 20px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid #777668;">
<tr><td style="padding:15px 0 8px;"><a href="https://playlane.co" style="font: bold 13px Arial,Helvetica,sans-serif;color:#FFF58A;text-decoration:underline;">playlane.co</a></td></tr>
<tr><td style="font: 11px/1.5 Arial,Helvetica,sans-serif;color:#B7B5AB;">You’re receiving this because you joined PlayLane. <a href="${UNSUB}" style="color:#B7B5AB;text-decoration:underline;">Unsubscribe</a></td></tr>
</table></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}

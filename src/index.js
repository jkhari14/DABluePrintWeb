// Cloudflare Worker for da-blueprint.com
//
// Serves the static site via the ASSETS binding and handles the contact form
// submission at POST /api/contact, sending the inquiry through the native
// Cloudflare Email Sending binding (no API token required).
//
// The sending domain must be onboarded to Email Sending once:
//   npx wrangler email sending enable da-blueprint.com

const TO = ["hello@da-blueprint.com", "jahleel_murray@da-blueprint.com"];
const BCC = ["jkhari14@gmail.com"];
const FROM = { email: "hello@da-blueprint.com", name: "D.A. BluePrint Technologies" };

const CALENDLY_URL = "https://calendly.com/jahleel_murray-da-blueprint/product-consultation";
const CONFIRM_SUBJECT = "Thank You for Contacting D.A. BluePrint Technologies — Next Steps!";

const INQUIRY_LABELS = {
  consultation: "Schedule a Consultation",
  demo: "Book a Demo",
  pricing: "Learn About Subscriptions and Pricing",
  client: "Become a Client",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/contact") {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
      }
      return handleContact(request, env);
    }

    // Everything else is a static asset.
    return env.ASSETS.fetch(request);
  },
};

async function handleContact(request, env) {
  // Parse JSON (from our fetch) or a classic form POST as a fallback.
  let data;
  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      data = await request.json();
    } else {
      data = Object.fromEntries(await request.formData());
    }
  } catch {
    return json({ error: "We couldn't read your submission. Please try again." }, 400);
  }

  // Honeypot: real users never fill this hidden field. Silently "succeed" for bots.
  if ((data.company_website || "").trim()) {
    return json({ ok: true });
  }

  const first = (data.first_name || "").trim();
  const last = (data.last_name || "").trim();
  const email = (data.email || "").trim();
  const inquiry = (data.inquiry_type || "").trim();

  if (!first || !last || !email || !inquiry) {
    return json({ error: "Please complete all required fields." }, 400);
  }
  if (!EMAIL_RE.test(email)) {
    return json({ error: "Please enter a valid email address." }, 400);
  }

  const title = (data.title || "").trim();
  const org = (data.organization || "").trim();
  const phone = (data.phone || "").trim();
  const name = `${first} ${last}`;
  const inquiryLabel = INQUIRY_LABELS[inquiry] || inquiry;

  const rows = [
    ["Inquiry", inquiryLabel],
    ["Name", name],
    ["Email", email],
    ["Phone", phone || "—"],
    ["Title", title || "—"],
    ["Organization", org || "—"],
  ];

  const text =
    `New contact inquiry from da-blueprint.com\n\n` +
    rows.map(([k, v]) => `${(k + ":").padEnd(14)}${v}`).join("\n");

  const html =
    `<h2 style="margin:0 0 16px;font-family:system-ui,sans-serif">New contact inquiry</h2>` +
    `<table style="border-collapse:collapse;font-family:system-ui,sans-serif;font-size:14px">` +
    rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:6px 16px 6px 0;color:#666;vertical-align:top">${k}</td>` +
          `<td style="padding:6px 0"><strong>${escapeHtml(v)}</strong></td></tr>`
      )
      .join("") +
    `</table>`;

  // 1) Team notification — authoritative. If this fails, the lead is lost, so we 502.
  try {
    await env.EMAIL.send({
      to: TO,
      bcc: BCC,
      from: FROM,
      replyTo: email, // hitting "reply" in the inbox answers the lead
      subject: `New inquiry: ${inquiryLabel} — ${name}`,
      text,
      html,
    });
  } catch (err) {
    console.error(`Team notification failed: ${err.code || ""} ${err.message || err}`);
    return json(
      { error: "We couldn't send your inquiry right now. Please email hello@da-blueprint.com." },
      502
    );
  }

  // 2) Branded confirmation to the submitter — best-effort. Never blocks the lead
  //    or the visitor's success state; failures are logged only.
  try {
    await sendConfirmation({ env, request, to: email, firstName: first, inquiryLabel });
  } catch (err) {
    console.error(`Confirmation email failed: ${err.code || ""} ${err.message || err}`);
  }

  return json({ ok: true });
}

// Sends the styled, logo'd confirmation to the person who submitted the form.
async function sendConfirmation({ env, request, to, firstName, inquiryLabel }) {
  // Pull the small email logo from our own static assets for CID inline embedding
  // (shows even when the client blocks remote images).
  let logoBuf = null;
  try {
    const logoRes = await env.ASSETS.fetch(
      new Request(new URL("/assets/logo-email.jpg", request.url))
    );
    if (logoRes.ok) logoBuf = await logoRes.arrayBuffer();
  } catch (err) {
    console.error("Logo fetch for confirmation failed:", err.message || err);
  }

  const { html, text } = confirmationBody({ firstName, inquiryLabel, hasLogo: !!logoBuf });

  const message = {
    to,
    from: FROM,
    replyTo: "hello@da-blueprint.com",
    subject: CONFIRM_SUBJECT,
    html,
    text,
  };

  if (logoBuf) {
    message.attachments = [
      {
        content: logoBuf,
        filename: "logo.jpg",
        type: "image/jpeg",
        disposition: "inline",
        contentId: "logo",
      },
    ];
  }

  await env.EMAIL.send(message);
}

// Confirmation email markup, styled to match the website (dark navy card,
// light-blue accent, Inter/Arial). Table-based + inline styles for email clients.
function confirmationBody({ firstName, inquiryLabel, hasLogo }) {
  const name = escapeHtml(firstName) || "there";
  const inquiry = escapeHtml(inquiryLabel);
  const logoImg = hasLogo
    ? `<img src="cid:logo" width="120" height="120" alt="D.A. BluePrint Technologies" style="display:block;border:0;border-radius:16px;outline:none;text-decoration:none;">`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background-color:#eef2f7;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef2f7;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;">
        <tr><td style="background-color:#052d49;border-radius:24px;padding:44px 40px;font-family:'Inter',Arial,Helvetica,sans-serif;">

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding-bottom:28px;">${logoImg}</td></tr></table>

          <h1 style="margin:0 0 14px;color:#ffffff;font-size:23px;line-height:1.3;font-weight:600;text-align:center;font-family:'Inter',Arial,Helvetica,sans-serif;">
            Thank you for contacting us, ${name}.
          </h1>

          <p style="margin:0 0 22px;color:#c7d3dd;font-size:15px;line-height:1.7;text-align:center;font-family:'Inter',Arial,Helvetica,sans-serif;">
            We've received your inquiry and a member of our team will follow up with you shortly. We're looking forward to showing you how D.A. BluePrint supports your filing workflows.
          </p>

          <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 28px;">
            <tr><td align="center" style="border:1px solid rgba(127,183,216,0.28);border-radius:999px;padding:7px 16px;">
              <span style="color:#7fb7d8;font-size:12px;letter-spacing:.08em;text-transform:uppercase;font-family:'Inter',Arial,Helvetica,sans-serif;">Your inquiry &middot; ${inquiry}</span>
            </td></tr>
          </table>

          <p style="margin:0 0 18px;color:#c7d3dd;font-size:15px;line-height:1.7;text-align:center;font-family:'Inter',Arial,Helvetica,sans-serif;">
            Want to move things forward now? Grab a time for a product consultation:
          </p>

          <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto 8px;">
            <tr><td align="center" bgcolor="#7fb7d8" style="border-radius:999px;">
              <a href="${CALENDLY_URL}" target="_blank" style="display:inline-block;padding:15px 34px;color:#062033;font-size:15px;font-weight:600;text-decoration:none;font-family:'Inter',Arial,Helvetica,sans-serif;border-radius:999px;">
                Schedule a Product Consultation &rarr;
              </a>
            </td></tr>
          </table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:32px 0 0;border-top:1px solid rgba(127,183,216,0.16);margin-top:32px;"></td></tr></table>

          <p style="margin:24px 0 0;color:#8ca3b5;font-size:13px;line-height:1.7;text-align:center;font-family:'Inter',Arial,Helvetica,sans-serif;">
            Questions? Just reply to this email, or reach us at
            <a href="mailto:hello@da-blueprint.com" style="color:#7fb7d8;text-decoration:none;">hello@da-blueprint.com</a>
            &middot; <a href="tel:3369906429" style="color:#7fb7d8;text-decoration:none;">(336) 990-6429</a>
          </p>
          <p style="margin:16px 0 0;color:#5f7488;font-size:12px;text-align:center;font-family:'Inter',Arial,Helvetica,sans-serif;">
            D.A. BluePrint Technologies &middot; New York City
          </p>

        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text =
    `Thank you for contacting D.A. BluePrint Technologies, ${firstName || "there"}.\n\n` +
    `We've received your inquiry (${inquiryLabel}) and a member of our team will follow up with you shortly.\n\n` +
    `Want to move things forward now? Schedule a product consultation:\n${CALENDLY_URL}\n\n` +
    `Questions? Reply to this email or reach us at hello@da-blueprint.com or (336) 990-6429.\n\n` +
    `— D.A. BluePrint Technologies\nNew York City`;

  return { html, text };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

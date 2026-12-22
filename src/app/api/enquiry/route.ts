import { randomUUID } from "node:crypto";

// The contact form's enquiry, passed on to the CRM, where it becomes a lead.
// It goes through this server because the CRM only accepts it with a secret
// key, which a browser must never see. The form sends its email by itself.
export const maxDuration = 60;

// Waits before each try (ms): rides out a CRM that is restarting. Every try
// carries the same `ref`, so an enquiry can't be saved twice.
const TRIES = [0, 1000, 4000, 10000];

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

export async function POST(request: Request) {
  // Only from this website's own pages.
  const origin = request.headers.get("origin") ?? "";
  if (!URL.canParse(origin) || new URL(origin).host !== request.headers.get("host")) {
    return Response.json({ ok: false }, { status: 403 });
  }

  const form = await request.json().catch(() => null);
  if (!form || typeof form !== "object") return Response.json({ ok: false }, { status: 400 });

  // Visitors never see this field; only a spam robot fills it in.
  if (form.extra_note) return Response.json({ ok: true });

  const key = process.env.WEBSITE_LEADS_KEY?.trim();
  if (!key) return Response.json({ ok: false }, { status: 503 });

  const body = JSON.stringify({
    ref: randomUUID(),
    name: text(form.name, 200),
    email: text(form.email, 200),
    mobile: text(form.phone, 40),
    subjects: Array.isArray(form.subjects) ? form.subjects.slice(0, 10).map((s: unknown) => text(s, 80)) : [],
    message: text(form.message, 5000),
    // For the CRM's limit on enquiries per visitor.
    visitorIp: text(request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim(), 100),
  });

  const crm = process.env.CRM_API_URL || "https://crm-api.fintness.in";
  let problem = "";
  for (const wait of TRIES) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const response = await fetch(`${crm}/api/website-leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-website-key": key },
        body,
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) return Response.json({ ok: true });
      problem = `status ${response.status}`;
      if (response.status < 500) break; // refused: asking again won't help
    } catch (error) {
      problem = error instanceof Error ? error.name : "no answer";
    }
  }
  console.error("[enquiry] did not reach the CRM:", problem);
  return Response.json({ ok: false }, { status: 502 });
}

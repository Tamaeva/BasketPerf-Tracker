// BasketPerf : l'agenda des séances au format iCal, pour Google Agenda (ou tout autre agenda).
// À installer une fois dans Supabase > Edge Functions, sous le nom « calendar », avec « Verify JWT » désactivé (voir INSTALLATION.md).
// Adresse : https://<projet>.supabase.co/functions/v1/calendar?link=<lien secret>
// Le lien secret est vérifié par la base (calendar_events dans supabase.sql) : sans lui, rien n'est lisible.

const SITE = 'https://tamaeva.github.io/BasketPerf-Tracker/';

function publicKey() {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    if (keys.default) return keys.default;
  } catch (_) { /* ancienne présentation des clés */ }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? '';
}

type Day = { id: string; day: string; title: string; start: string; end: string; exercises: { name: string; done: boolean }[] };

// texte iCal : virgules, points-virgules et retours à la ligne protégés
const text = (s: string) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// lignes de 75 octets au plus, sans couper un caractère
function fold(line: string) {
  const bytes = (c: string) => new TextEncoder().encode(c).length;
  let out = '', size = 0;
  for (const c of line) {
    if (size + bytes(c) > 75) { out += '\r\n '; size = 1; }
    out += c; size += bytes(c);
  }
  return out;
}

export function ics(data: { zone: string; events: Day[] }, stamp: string) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BasketPerf//Agenda//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:BasketPerf', 'X-WR-TIMEZONE:' + data.zone, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const e of data.events) {
    const done = e.exercises.filter((x) => x.done).length, all = e.exercises.length;
    const list = e.exercises.map((x) => (x.done ? '✓ ' : '• ') + x.name).join('\n');
    lines.push('BEGIN:VEVENT', 'UID:' + e.id + '@basketperf', 'DTSTAMP:' + stamp, 'DTSTART:' + e.start, 'DTEND:' + e.end,
      'SUMMARY:' + text('🏀 ' + e.title + (done === all ? ' ✓' : '')),
      'DESCRIPTION:' + text(`${done} sur ${all} exercice${all > 1 ? 's' : ''} fait${all > 1 ? 's' : ''}\n${list}\n\n${SITE}#jour/${e.day}`),
      'URL:' + SITE + '#jour/' + e.day, 'TRANSP:OPAQUE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };

Deno.serve(async (req: Request) => {
  const link = new URL(req.url).searchParams.get('link') ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(link)) return new Response('Lien inconnu.', { status: 404, headers });
  const res = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/calendar_events', {
    method: 'POST',
    headers: { apikey: publicKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ link }),
  });
  if (!res.ok) return new Response('Agenda indisponible.', { status: 502, headers });
  const data = await res.json();
  if (!data) return new Response('Lien inconnu.', { status: 404, headers });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return new Response(ics(data, stamp), { headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="basketperf.ics"' } });
});

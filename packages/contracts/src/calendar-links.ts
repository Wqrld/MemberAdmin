/**
 * "Add to calendar" links for a single event. Pure, so the web app and the
 * confirmation email build identical links; the `.ics` download covers Apple
 * Calendar and everything else.
 */
export interface CalendarEventInput {
  title: string;
  description?: string | null;
  /** Free-form place, e.g. "Sporthal, Hoofdstraat 1". */
  location?: string | null;
  startsAt: Date | string;
  endsAt: Date | string;
  /** All-day events carry dates, not times; `timezone` decides which date. */
  allDay?: boolean;
  timezone?: string;
  /** Link back to the activity page. */
  url?: string | null;
}

const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value));

/** `20261105T190000Z` */
function compactUtc(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

/** `20261105` in the event's own time zone. */
function compactDate(date: Date, timeZone: string | undefined): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}${get('month')}${get('day')}`;
}

function details(event: CalendarEventInput): string {
  const text = (event.description ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  return [text, event.url ?? ''].filter(Boolean).join('\n\n');
}

export function googleCalendarUrl(event: CalendarEventInput): string {
  const start = toDate(event.startsAt);
  const end = toDate(event.endsAt);
  const dates = event.allDay
    ? // Google's all-day end date is exclusive.
      `${compactDate(start, event.timezone)}/${compactDate(new Date(end.getTime() + 86_400_000), event.timezone)}`
    : `${compactUtc(start)}/${compactUtc(end)}`;
  const params = new URLSearchParams({ action: 'TEMPLATE', text: event.title, dates });
  const body = details(event);
  if (body) params.set('details', body);
  if (event.location) params.set('location', event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function outlookCalendarUrl(event: CalendarEventInput): string {
  const params = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: event.title,
    startdt: toDate(event.startsAt).toISOString(),
    enddt: toDate(event.endsAt).toISOString(),
  });
  if (event.allDay) params.set('allday', 'true');
  const body = details(event);
  if (body) params.set('body', body);
  if (event.location) params.set('location', event.location);
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`;
}

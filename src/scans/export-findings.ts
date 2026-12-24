import type { TrackedFindingDto } from './dto/finding.dto.js';

const COLUMNS = [
  'severity',
  'status',
  'title',
  'method',
  'path',
  'evidence',
  'advice',
  'owasp',
  'statusReason',
  'firstSeenAt',
  'lastSeenAt',
] as const;

const toText = (value: string | Date | null) =>
  value instanceof Date ? value.toISOString() : (value ?? '');

const toRows = (findings: TrackedFindingDto[]) =>
  findings.map((finding) => COLUMNS.map((column) => toText(finding[column])));

function toCell(text: string): string {
  // A spreadsheet would run text that starts like this as a formula.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toCsv(findings: TrackedFindingDto[]): string {
  const lines = [[...COLUMNS], ...toRows(findings)].map((row) =>
    row.map(toCell).join(','),
  );
  // The first character tells Excel that this is UTF-8.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export function toHtml(
  apiName: string,
  findings: TrackedFindingDto[],
  createdAt: Date,
): string {
  const title = escapeHtml(`Security findings for ${apiName}`);
  const toRow = (cells: string[], tag: 'th' | 'td') =>
    `<tr>${cells.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
body { font-family: sans-serif; margin: 2rem; }
table { border-collapse: collapse; }
th, td { border: 1px solid #ccc; padding: 0.5rem; text-align: left; vertical-align: top; }
</style>
</head>
<body>
<h1>${title}</h1>
<p>Created ${createdAt.toISOString()}. Findings: ${findings.length}.</p>
<table>
<thead>${toRow([...COLUMNS], 'th')}</thead>
<tbody>
${toRows(findings)
  .map((row) => toRow(row, 'td'))
  .join('\n')}
</tbody>
</table>
</body>
</html>
`;
}

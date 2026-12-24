import { toCsv, toHtml } from './export-findings.js';

const SEEN_AT = new Date('2026-12-24T10:00:00Z');

const finding = {
  id: '01a2a97c-1a7f-779e-9677-4d2e8b5e495f',
  rule: 'PERSONAL_DATA',
  severity: 'INFO',
  title: 'Personal data',
  method: 'GET',
  path: '/users',
  evidence: '1 found',
  advice: 'Check it.',
  owasp: 'API3:2023',
  status: 'OPEN',
  statusReason: null,
  firstSeenAt: SEEN_AT,
  lastSeenAt: SEEN_AT,
} as const;

describe('toCsv', () => {
  it('writes a header and one line for each finding', () => {
    expect(toCsv([finding])).toBe(
      '\uFEFF"severity","status","title","method","path","evidence","advice","owasp","statusReason","firstSeenAt","lastSeenAt"\r\n' +
        '"INFO","OPEN","Personal data","GET","/users","1 found","Check it.","API3:2023","","2026-12-24T10:00:00.000Z","2026-12-24T10:00:00.000Z"\r\n',
    );
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1'])(
    'does not let %j run as a formula',
    (statusReason) => {
      expect(toCsv([{ ...finding, statusReason }])).toContain(
        `"'${statusReason}"`,
      );
    },
  );

  it('keeps quotes, commas and new lines inside one cell', () => {
    const statusReason = 'He said "no",\nso we wait';

    expect(toCsv([{ ...finding, statusReason }])).toContain(
      '"He said ""no"",\nso we wait"',
    );
  });
});

describe('toHtml', () => {
  it('shows text from users as text', () => {
    const attack = `<img src=x onerror="alert('hi')">&`;

    const html = toHtml(
      attack,
      [{ ...finding, path: attack, statusReason: attack }],
      SEEN_AT,
    );

    expect(html).not.toContain('<img');
    expect(html).toContain(
      '<td>&lt;img src=x onerror=&quot;alert(&#39;hi&#39;)&quot;&gt;&amp;</td>',
    );
  });
});
